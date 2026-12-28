import { test } from "node:test";
import assert from "node:assert/strict";
import { planPairs, calibratePairs } from "../src/policy/pairs.ts";
import { diagnosisTable } from "../src/policy/diagnosis.ts";

const issue = (code) => [{ id: "target", code }];
const control = (id, code) => ({ id, witness: id + "-active", failures: code ? issue(code) : [] });
const plan = {
  checks: [{ id: "target", coverage: 1 }],
  controls: [control("baseline"), control("a", "one"), control("b", "two")],
};
const change = (id) => ({ targets: [id], restored: id + "-restored" });
const pairing = { baseline: "baseline", changes: { a: change("a"), b: change("b") } };
const singles = plan.controls.map(({ id, witness, failures }) => ({
  id,
  witness,
  checks: [
    {
      id: "target",
      coverage: 1,
      ...(failures.length ? { outcome: "fail", code: failures[0].code } : { outcome: "pass" }),
    },
  ],
}));
const step = (applied, restored, target) => ({
  applied,
  restored,
  before: applied.map((id) => id + "-active"),
  after: applied.map((id) => id + (restored.includes(id) ? "-restored" : "-active")),
  checks: structuredClone(singles[target].checks),
});
const edits = ["a", "b"],
  reverse = ["b", "a"];
const row = {
  edits,
  steps: [
    step(edits, [], 1),
    step(reverse, [], 1),
    step(reverse, ["a"], 2),
    step(reverse, edits, 0),
  ],
};
const grade = (observations) => calibratePairs(plan, pairing, singles, observations);
const group = {
  name: "name",
  book: "test",
  storyId: "test--default",
  engine: "webkit",
  plan,
  evidence: singles,
  pairing: { plan: pairing, evidence: [row] },
};

void test("reject conflicting targets, identify shared causes and keep valid edits in scope", () => {
  const extra = {
    ...plan,
    controls: [
      ...plan.controls,
      control("copy", "one"),
      control("alias", "one"),
      control("v1"),
      control("v2"),
    ],
  };
  const changes = {
    ...pairing.changes,
    copy: null,
    alias: change("a"),
    v1: change("v1"),
    v2: change("v2"),
  };
  const { included, excluded } = planPairs(extra, { ...pairing, changes });
  assert.equal(included.length, 9);
  assert.equal(excluded.filter((r) => r.reason === "structural").length, 5);
  assert.equal(excluded.filter((r) => r.reason === "overlap").length, 1);
  assert.equal(included.filter((r) => r.category === "valid").length, 1);
  assert.equal(included.filter((r) => r.category === "mixed").length, 6);
  assert.equal(included.filter((r) => r.category === "competing").length, 2);
  const shared = {
    ...plan,
    controls: [control("baseline"), control("a", "one"), control("b", "one")],
  };
  assert.equal(planPairs(shared, pairing).included[0].category, "shared");
  for (const invalid of [
    {},
    { baseline: "b", changes },
    { ...pairing, changes: { a: change("a") } },
    { ...pairing, changes: { a: change("a"), b: { ...change("b"), restored: "b-active" } } },
  ])
    assert.throws(() => planPairs(plan, invalid));
});

void test("a masked cause counts only after reverse-order replay, a partial fix and full restoration", () => {
  const result = grade([row]);
  assert.equal(result.outcome, "pass");
  assert.equal(result.pairs[0].verdict, "masked");
  assert.deepEqual(result.pairs[0].replayed, ["a"]);
  assert.equal(result.pairs[0].indistinguishableFrom, "a");
  const { finding, cases } = diagnosisTable([group]);
  assert.equal(finding.classifies, true);
  const [one, two] = finding.collision;
  assert.deepEqual(cases[one].defects, [1]);
  assert.deepEqual(cases[two].defects, [1, 2]);
  for (const [n, checks, expected] of [
    [0, singles[0].checks, "missed"],
    [0, [{ ...singles[1].checks[0], code: "other" }], "wrong-reason"],
    [1, singles[2].checks, "order-dependent"],
    [2, singles[0].checks, "repair-failed"],
    [3, singles[2].checks, "repair-failed"],
    [2, [{ ...singles[2].checks[0], coverage: 2 }], "repair-failed"],
  ]) {
    const broken = structuredClone(row);
    broken.steps[n].checks = checks;
    const actual = grade([broken]);
    assert.equal(actual.outcome, "fail");
    assert.equal(actual.pairs[0].verdict, expected);
  }
});

void test("changed witnesses, duplicate observations, late errors and missing stages can never earn credit", () => {
  for (const change of [
    (r) => r.steps[0].before.reverse(),
    (r) => (r.steps[0].after[0] = "stale"),
    (r) => (r.steps[2].before[0] = "removed"),
    (r) => (r.steps[2].after[0] = "other"),
    (r) => (r.steps[1].checks[0].coverage = 0),
    (r) => (r.steps[1].checks[0].outcome = "unknown"),
    (r) => (r.steps[2].restored = []),
    (r) => r.steps.pop(),
    (r) => r.steps.push(r.steps[0]),
    (r) => (r.error = "page crashed"),
    (r) => r.steps[0].checks.push(r.steps[0].checks[0]),
  ]) {
    const broken = structuredClone(row);
    change(broken);
    assert.equal(grade([broken]).outcome, "unknown");
    assert.throws(() =>
      diagnosisTable([{ ...group, pairing: { plan: pairing, evidence: [broken] } }]),
    );
  }
  for (const bad of [[], [row, row], [undefined], null])
    assert.equal(grade(bad).outcome, "unknown");
  assert.equal(calibratePairs(plan, pairing, singles.slice(1), [row]).outcome, "unknown");
  assert.throws(() => diagnosisTable([{ ...group, engine: "chromium" }, group]));
});
