import assert from "node:assert/strict";
import { test } from "node:test";
import { createRepairReview } from "../src/policy/repair.ts";

const controls = {
  checks: [{ id: "memo", coverage: 16 }],
  controls: [
    { id: "good", witness: "id + payee", failures: [] },
    { id: "omit", witness: "payee", failures: [{ id: "memo", code: "id" }] },
  ],
};
let sequence = 0;
function result(failures) {
  const identity = {
    storyId: "pay",
    inputRevision: "candidate-" + failures,
    runId: String(++sequence),
  };
  return {
    ...identity,
    protectedRevision: "independent",
    checks: ["a", "b", "c", "d"].map((id, i) => ({
      id,
      outcome: i < failures ? "fail" : "pass",
      coverage: 16,
    })),
    calibration: {
      ...identity,
      observations: [
        {
          id: "good",
          witness: "id + payee",
          checks: [{ id: "memo", coverage: 16, outcome: "pass" }],
        },
        {
          id: "omit",
          witness: "payee",
          checks: [{ id: "memo", coverage: 16, outcome: "fail", code: "id" }],
        },
      ],
    },
  };
}

void test("a copied result, an unrelated error and a bare list of catches cannot approve a repair", () => {
  for (const change of [
    (input, baseline) => {
      input.calibration = baseline.calibration;
    },
    (input, baseline) => {
      input.runId = input.calibration.runId = baseline.runId;
    },
    (input) => {
      input.calibration.storyId = "checkout";
    },
    (input) => {
      input.calibration.inputRevision = "another";
    },
    (input) => {
      input.calibration.observations[1].checks[0].code = "payee";
    },
    (input) => {
      input.calibration.observations[1].error = "unhandled";
    },
    (input) => {
      input.calibration.observations[0].checks[0] = {
        id: "memo",
        coverage: 16,
        outcome: "fail",
        code: "id",
      };
    },
    (input) => {
      delete input.calibration;
      input.caught = ["omit"];
    },
    (input) => {
      input.checks[0] = null;
    },
  ]) {
    const baseline = result(2);
    const review = createRepairReview(baseline, controls, () => false);
    const trial = result(0);
    change(trial, baseline);
    assert.throws(() => review.record(trial));
    assert.throws(() => review.record(result(0)), /closed/);
  }
});

void test("the host cannot inadvertently weaken a running plan by mutating the original object", () => {
  const plan = structuredClone(controls);
  const review = createRepairReview(result(1), plan, () => false);
  plan.controls[1].failures[0].code = "payee";
  const trial = result(0);
  trial.calibration.observations[1].checks[0].code = "payee";
  assert.throws(() => review.record(trial), /wrong-reason/);
});

void test("the judge stops on changed evidence, a missing negative control, scope loss or attempted policy weakening", () => {
  for (const input of [
    { ...result(0), protectedRevision: "weaker" },
    { ...result(0), calibration: null },
    { ...result(0), checks: result(0).checks.slice(1) },
  ])
    assert.throws(() => createRepairReview(result(2), controls, () => false).record(input));
  for (const key of ["outcome", "coverage"]) {
    const trial = result(0);
    trial.checks[0][key] = key === "coverage" ? 15 : "unknown";
    assert.throws(() => createRepairReview(result(2), controls, () => false).record(trial));
  }
  assert.throws(
    () => createRepairReview({ ...result(1), protectedRevision: "" }, controls, () => false),
    /protected/i,
  );
  assert.throws(
    () =>
      createRepairReview(
        result(1),
        { ...controls, controls: [...controls.controls, controls.controls[0]] },
        () => false,
      ),
    /control/i,
  );
  assert.throws(() => createRepairReview(result(0), controls, () => false), /baseline/i);
  assert.throws(
    () => createRepairReview({ ...result(1), calibration: null }, controls, () => false),
    /control/i,
  );
});

void test("a manual stop before a write remains latched and a repaired trial cannot be reopened", () => {
  let stopped = false;
  const review = createRepairReview(result(2), controls, () => stopped);
  stopped = true;
  assert.throws(() => review.guard(), /operator/i);
  stopped = false;
  assert.throws(() => review.record(result(0)), /operator/i);
  const repaired = createRepairReview(result(2), controls, () => false);
  assert.equal(repaired.record(result(0)), "accepted");
  assert.throws(() => repaired.guard(), /accepted/i);
});

void test("two unchanged attempts or three improving failures stop before a further candidate", () => {
  const flat = createRepairReview(result(2), controls, () => false);
  assert.equal(flat.record(result(2)), "retry");
  assert.equal(flat.record(result(2)), "stalled");
  assert.throws(() => flat.guard(), /stalled/);
  const better = createRepairReview(result(4), controls, () => false);
  assert.equal(better.record(result(3)), "retry");
  assert.equal(better.record(result(2)), "retry");
  assert.equal(better.record(result(1)), "exhausted");
  assert.throws(() => better.guard(), /exhausted/);
  const worse = createRepairReview(result(1), controls, () => false);
  assert.throws(() => worse.record(result(2)), /regress/i);
});
