import manifest from "../package.json" with { type: "json" };
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePolicy } from "../src/policy/resolve.ts";
import { diagnostic, isReport, report, sameRun, exitCode } from "../src/policy/report.ts";
import { recommended } from "../src/policy/recommended.ts";

const baseline = {
  name: "baseline",
  version: "1",
  extends: [recommended],
  rules: {
    RC01: { locked: true },
    ST08: { locked: true },
    LY01: { locked: true },
  },
};

function preset(overrides) {
  return { name: "project", version: "1.0", extends: [baseline], ...overrides };
}

void test("strict budgets preserve the lock and each effective origin", () => {
  const { rules } = resolvePolicy(preset({ rules: { LY01: { severity: "error", limit: 0 } } }));
  assert.equal(rules.LY01.limit, 0);
  assert.equal(rules.LY01.origins.limit, "project@1.0");
  assert.equal(rules.LY01.origins.locked, "baseline@1");
  assert.equal(rules.LY01.origins.definition, "ui-verifier@" + manifest.version);
});

void test("a later layer cannot bypass a lock through order, adapters, target selection or weaker minima", () => {
  const minimum = {
    ...recommended.definitions.find((rule) => rule.id === "RC01"),
    id: "contrast",
    budget: "min",
  };
  const required = preset({
    definitions: [minimum],
    rules: { contrast: { limit: 4.5, targets: ["item"], locked: true } },
  });
  const app = (overrides) => resolvePolicy(preset({ extends: [required], ...overrides }));
  for (const settings of [
    { limit: 4 },
    { targets: [] },
    { targets: ["other"] },
    { locked: false },
    { severity: "off" },
    { limit: NaN },
  ])
    assert.throws(() => app({ rules: { contrast: settings } }));
  for (const layers of [
    [required, preset({ disabledAdapters: ["react-source"] })],
    [preset({ disabledAdapters: ["react-source"] }), required],
  ]) {
    assert.throws(() => resolvePolicy(preset({ extends: layers })), /locked/);
  }
  assert.equal(app({ rules: { contrast: { limit: 7 } } }).rules.contrast.limit, 7);
  assert.throws(() => app({ rules: { LY01: { limit: 2 } } }), /locked/);
  assert.throws(() => app({ rules: { ST08: "warn" } }), /locked/);
});

void test("ambiguous rules, cycles and missing requirements fail closed", () => {
  const cycle = preset({});
  cycle.extends.push(cycle);
  assert.throws(() => resolvePolicy(cycle), /Cycle/);
  const rule = recommended.definitions.find((rule) => rule.id === "RC01");
  assert.throws(
    () => resolvePolicy(preset({ definitions: [{ ...rule, version: "2.0.0" }] })),
    /Incompatible/,
  );
  assert.throws(
    () => resolvePolicy(preset({ definitions: [{ ...rule, id: "extra", requires: ["missing"] }] })),
    /Missing/,
  );
});

const identity = { storyId: "row--default", inputRevision: "a", runId: "first" };
void test("exceptions expire at midnight UTC, stay visible and never turn failures green", () => {
  const exception = {
    scope: identity.storyId,
    owner: "billing",
    reason: "Rework pending",
    expires: "2027-01-02",
    ruleId: "ST08",
  };
  const config = preset({ exceptions: [exception] });
  const policy = resolvePolicy(config, "2027-01-01");
  const observed = report(
    identity,
    policy,
    "revision",
    [{ ruleId: "ST08", outcome: "fail" }],
    {},
    { today: "2027-01-01" },
  );
  assert.equal(observed.findings[0].outcome, "fail");
  assert.equal(observed.findings[0].exception.owner, "billing");
  assert.equal(observed.exitCode, 0);
  assert.throws(
    () => report(identity, policy, "revision", [], {}, { today: "2027-01-02" }),
    /Expired/,
  );
  assert.throws(() => resolvePolicy(config, "2027-01-02"), /Expired/);
  assert.throws(() => resolvePolicy(preset({ exceptions: [{ ...exception, owner: "" }] })));
});

void test("one axe exception cannot waive another check, story or unnamed observation", () => {
  const exception = {
    ruleId: "axe/landmark-unique",
    scope: identity.storyId,
    owner: "shop",
    reason: "The example compares two copies.",
    expires: "2099-01-01",
  };
  const config = (ids) =>
    preset({
      rules: { axe: "error" },
      exceptions: ids.map((ruleId) => ({ ...exception, ruleId })),
    });
  const issue = (rule, outcome = "fail") => ({
    ruleId: "axe",
    outcome,
    method: "browser",
    subject: "nav",
    scope: "fixture",
    summary: "Inspect",
    ...(rule && { witness: { rule } }),
  });
  const policy = resolvePolicy(config([exception.ruleId]));
  const landmark = issue("landmark-unique");
  const contrast = issue("color-contrast");
  const run = (findings, story = identity) => report(story, policy, "policy", findings, {});
  assert.equal(run([landmark]).exitCode, 0);
  assert.equal(run([landmark], { ...identity, storyId: "row--other" }).exitCode, 1);
  assert.equal(run([issue(undefined, "unknown")]).exitCode, 2);
  const error = run([issue("landmark-unique", "error")]);
  assert.equal(error.exitCode, 3);
  assert.doesNotMatch(diagnostic(error.findings[0]), /Covered by/);
  const pair = JSON.parse(JSON.stringify(run([landmark, contrast])));
  assert.ok(isReport(pair));
  assert.equal(pair.exitCode, 1);
  assert.deepEqual(pair.findings[0].exception, exception);
  assert.equal(pair.findings[0].outcome, "fail");
  assert.match(
    diagnostic(pair.findings[0]),
    /\[axe\/landmark-unique\] fail.*Covered by axe\/landmark-unique exception until 2099-01-01/,
  );
  assert.doesNotMatch(diagnostic(pair.findings[1]), /Covered by/);
  assert.equal(pair.findings[1].exception, undefined);
  const broad = report(
    identity,
    resolvePolicy(config(["axe"])),
    "policy",
    [landmark, contrast],
    {},
  );
  assert.equal(broad.exitCode, 0);
  const ambiguous = { ...exception, ruleId: "axe", axeRule: "landmark-unique" };
  assert.throws(() => resolvePolicy(preset({ exceptions: [ambiguous] })), /axeRule/);
  const misleading = structuredClone(broad);
  misleading.policy.exceptions = [ambiguous];
  assert.equal(isReport(misleading), false);
  assert.equal(run(broad.findings).exitCode, 1);
  const both = resolvePolicy(config([exception.ruleId, "axe/color-contrast"]));
  assert.equal(report(identity, both, "policy", [landmark, contrast], {}).exitCode, 0);
  for (const tamper of [
    (r) => {
      r.findings[0].witness.rule = "color-contrast";
    },
    (r) => {
      delete r.findings[0].witness;
    },
    (r) => {
      r.findings[1].exception = exception;
    },
    (r) => {
      r.policy.exceptions.push({ ...exception, ruleId: "axe" });
    },
  ]) {
    const copy = structuredClone(pair);
    tamper(copy);
    copy.exitCode = exitCode(copy.findings);
    assert.equal(isReport(copy), false);
  }
  for (const ids of [
    ["axe/"],
    ["axe/*"],
    ["axe/bad/name"],
    ["axe/bad name"],
    ["axe", exception.ruleId],
    [exception.ruleId, "axe"],
    [exception.ruleId, exception.ruleId],
  ])
    assert.throws(() => resolvePolicy(config(ids)), /exception/i);
});

void test("serialized policies reject evidence for inherited property names", () => {
  const policy = JSON.parse(JSON.stringify(resolvePolicy(preset({}))));
  for (const ruleId of ["constructor", "toString", "__proto__"]) {
    const failure = { ruleId, outcome: "fail" };
    assert.throws(() => report(identity, policy, "policy", [failure], {}), /Undefined rule/);
  }
});

void test("missing required observations remain unknown, crashes outrank failures", () => {
  const policy = resolvePolicy(preset({ rules: { RC01: { targets: [identity.storyId] } } }));
  const run = report(identity, policy, "policy", [], {});
  assert.equal(run.findings[0].outcome, "unknown");
  assert.equal(run.exitCode, 2);
  const cases = [...run.findings, { severity: "error", outcome: "fail" }];
  assert.equal(exitCode(cases), 1);
  assert.equal(exitCode([...cases, { severity: "warn", outcome: "error" }]), 3);
});

void test("a reply must identify this run, story and revision", () => {
  for (const key of Object.keys(identity))
    assert.equal(sameRun(identity, { ...identity, [key]: "old" }), false);
  assert.equal(sameRun(identity, { ...identity }), true);
});

void test("the published preset cannot be bypassed by malformed policy, disabled dependencies or cycles between rules", () => {
  const example = recommended.definitions.find((rule) => rule.id === "RC01");
  const a = { ...example, id: "a", requires: ["b"] };
  const b = { ...example, id: "b", requires: ["a"] };
  assert.throws(() => resolvePolicy(preset({ definitions: [a, b] })), /Cycle/);
  assert.throws(() => resolvePolicy(preset({ rules: { RC01: { locked: "false" } } })), /Invalid/);
  assert.throws(
    () =>
      resolvePolicy(
        preset({ definitions: [a, { ...b, requires: undefined }], rules: { b: "off" } }),
      ),
    /Missing/,
  );
  assert.throws(() => resolvePolicy(preset({ rules: { LY03: { limit: -2 } } })), /Invalid/);
  const { id, ...same } = example;
  assert.doesNotThrow(() => resolvePolicy(preset({ definitions: [{ ...same, id }] })));
});

void test("only literal severity strings may control the CI decision", () => {
  for (const invalid of [["error"], ["off"], 1, null]) {
    assert.throws(
      () => resolvePolicy(preset({ rules: { RC01: { severity: invalid } } })),
      /Invalid severity/,
    );
  }
});

void test("a transported verdict must still agree with its rule, target, exception and exit code", () => {
  const policy = resolvePolicy(
    preset({ rules: { LY01: { severity: "error", targets: [identity.storyId] } } }),
  );
  const verdict = {
    ruleId: "LY01",
    outcome: "fail",
    method: "browser",
    scope: "document width",
    subject: "document",
    summary: "Overflow",
  };
  const baseline = report(
    identity,
    policy,
    "policy",
    [verdict, { ...verdict, ruleId: "LY03", outcome: "pass" }],
    {},
  );
  const valid = JSON.parse(JSON.stringify(baseline));
  assert.equal(valid.exitCode, 1);
  assert.ok(isReport(valid));
  assert.equal(isReport({ ...valid, exitCode: 0 }), false);
  for (const damage of [
    (run) => {
      run.findings = [];
    },
    (run) => run.findings.shift(),
    (run) => {
      delete run.findings[0];
    },
    (run) => {
      run.findings[0].outcome = "failed";
    },
    (run) => {
      run.findings[0].severity = "warn";
    },
    (run) => {
      run.findings[0].ruleVersion = "other";
    },
    (run) => {
      run.findings[0].exception = { owner: "fixture" };
    },
    (run) => {
      run.policy.rules.LY01.definition.category = "Other";
    },
  ]) {
    const run = structuredClone(valid);
    damage(run);
    // Isolate the evidence check from the separate exit-code check above.
    run.exitCode = exitCode(run.findings);
    assert.equal(isReport(run), false);
  }
  const waived = resolvePolicy(
    preset({
      exceptions: [
        {
          ruleId: "LY01",
          scope: identity.storyId,
          owner: "orders",
          reason: "Fix in review",
          expires: "2030-06-01",
        },
      ],
    }),
    "2026-01-01",
  );
  const exception = report(identity, waived, "policy", [verdict], {}, { today: "2026-01-01" });
  assert.ok(isReport(exception));
  exception.findings[0].exception = { ...exception.findings[0].exception, owner: "other" };
  assert.equal(isReport(exception), false);
});
