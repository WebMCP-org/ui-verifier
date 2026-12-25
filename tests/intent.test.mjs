import assert from "node:assert/strict";
import { test } from "node:test";
import { checkActionTrace } from "../src/behavior/actions.ts";

const check = (targets, observations) =>
  checkActionTrace(
    "invoices",
    {
      records: ["A", "B"],
      steps: targets.map((target, i) => ({ target, action: "Step " + (i + 1) })),
    },
    observations,
  );

void test("a late commit cannot be hidden by an otherwise correct final log", () => {
  const blocked = { displayed: "A", effects: [] };
  const applied = { displayed: "B", effects: ["B"] };
  const retry = { displayed: "B", effects: ["B", "B"] };
  const targets = [null, "B", "B"];
  assert.equal(check(targets, [blocked, applied, retry]).outcome, "pass");
  const early = check(targets, [applied, applied, retry]);
  assert.equal(early.outcome, "fail");
  assert.deepEqual(early.steps, ["Step 1"]);
  assert.deepEqual(early.witness.effects, ["B"]);
  const twice = check(targets, [blocked, retry, retry]);
  assert.deepEqual(twice.steps, ["Step 1", "Step 2"]);
  assert.deepEqual(twice.witness.expected, ["B"]);
  assert.deepEqual(twice.witness.effects, ["B", "B"]);
  assert.equal(check(targets, [blocked, applied, applied]).outcome, "fail");
});

void test("the visible record and all earlier effects must agree independently", () => {
  const first = { displayed: "A", effects: ["A"] };
  const next = { displayed: "B", effects: ["A", "B"] };
  assert.equal(check(["A", "B"], [first, next]).outcome, "pass");
  for (const entry of [
    { ...next, displayed: "A" },
    { ...next, effects: ["B", "B"] },
    { ...next, effects: ["B", "A"] },
  ])
    assert.equal(check(["A", "B"], [first, entry]).outcome, "fail");
  assert.equal(check(["A", null], [first, first]).outcome, "pass");
  assert.equal(check(["A", null], [first, { effects: [] }]).outcome, "fail");
});

void test("missing logs and unmapped identities are inconclusive and never leave the adapter", () => {
  const privateText = "untrusted page content";
  for (const observation of [
    {},
    { effects: ["B"] },
    { displayed: "B" },
    { effects: [privateText], displayed: "B" },
    { displayed: privateText, effects: ["B"] },
  ]) {
    const item = check(["B"], [observation]);
    assert.equal(item.outcome, "unknown");
    assert(!JSON.stringify(item).includes(privateText));
  }
  const forbidden = check([null], [{ effects: [privateText] }]);
  assert.equal(forbidden.outcome, "fail");
  assert.deepEqual(forbidden.witness.effects, [null]);
  assert(!JSON.stringify(forbidden).includes(privateText));
  assert.equal(check([null], []).outcome, "unknown");
  assert.equal(check(["C"], []).outcome, "error");
  assert.equal(check([null], [{ effects: [] }, { effects: [] }]).outcome, "error");
});
