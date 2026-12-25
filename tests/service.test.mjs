import assert from "node:assert/strict";
import { test } from "node:test";
import { checkService, captureCallback, captureHttp } from "../src/behavior/service.ts";
import contract from "../examples/approval.contract.json" with { type: "json" };
import broken from "../examples/approval.broken.json" with { type: "json" };
import fixed from "../examples/approval.fixtures.json" with { type: "json" };

const failures = (rows) => rows.filter((f) => f.outcome === "fail").map((f) => f.ruleId);
void test("a legal missing variant yields data for a new story while the malformed mock remains a separate failure", () => {
  const findings = checkService(contract, broken);
  assert.deepEqual(failures(findings), ["API02", "API03"]);
  const gap = findings.find((f) => f.ruleId === "API02" && f.outcome === "fail");
  assert.deepEqual(gap.witness.candidate, {
    args: { response: { status: "payment_requires_action" } },
  });
  const covered = checkService(contract, { ...broken, fallbacks: fixed.fallbacks });
  assert.deepEqual(failures(covered), ["API03"]);
  const accepted = checkService(contract, fixed);
  assert.ok(accepted.every((f) => f.outcome === "pass"));
  assert.equal(accepted.find((f) => f.ruleId === "API02").coverage.variants, 3);
  assert.ok(!JSON.stringify(accepted).includes("1043"));
});

void test("branch coverage cannot be faked by an unowned default, unrecognized state, open union or empty mocks", () => {
  for (const fallback of [
    { variants: ["*"] },
    { owner: "" },
    { reason: "" },
    { state: "" },
    { variants: ["declined"] },
  ]) {
    assert.throws(() =>
      checkService(contract, { ...fixed, fallbacks: [{ ...fixed.fallbacks[0], ...fallback }] }),
    );
  }
  assert.throws(() =>
    checkService(contract, { ...fixed, mapping: { ...fixed.mapping, bogus: "state" } }),
  );
  const unsupported = checkService({ ...contract, response: { type: "object" } }, fixed);
  assert.equal(unsupported.find((f) => f.ruleId === "API02").outcome, "unknown");
  assert.equal(
    checkService(contract, { ...fixed, cases: [] }).find((f) => f.ruleId === "API03").outcome,
    "unknown",
  );
});

void test("a spy and an in-process Request/Response mock check actual outgoing payloads and preserve no user data", async () => {
  const approve = (id, call) => call({ invoiceId: id });
  const callback = await captureCallback("props", fixed.cases[0].response, (spy) =>
    approve("private invoice", spy),
  );
  const http = await captureHttp(
    "wire",
    new Response(JSON.stringify(fixed.cases[1].response)),
    async (send) => {
      const reply = await send(
        new Request("https://example.invalid/approve", {
          method: "POST",
          body: JSON.stringify({ invoiceId: "222" }),
        }),
      );
      assert.equal((await reply.json()).status, "declined");
    },
  );
  const results = checkService(contract, { ...fixed, cases: [callback, http] });
  assert.deepEqual(failures(results), ["request"]);
  assert.ok(!JSON.stringify(results).includes("private invoice"));
  await assert.rejects(
    captureCallback("empty", {}, () => {}),
    /exactly once/,
  );
  await assert.rejects(
    captureCallback("double", {}, (spy) => {
      spy({});
      spy({});
    }),
    /exactly once/,
  );
});
