import assert from "node:assert/strict";
import { test } from "node:test";
import { createRepairReview } from "../src/policy/repair.ts";

const result = (failures) => ({
  protectedRevision: "independent",
  checks: ["a", "b", "c", "d"].map((id, i) => ({
    id,
    outcome: i < failures ? "fail" : "pass",
    coverage: 16,
  })),
  caught: ["omit"],
});

void test("the judge stops on changed evidence, a missing negative control, scope loss or attempted policy weakening", () => {
  for (const input of [
    { ...result(0), protectedRevision: "weaker" },
    { ...result(0), caught: [] },
    { ...result(0), checks: result(0).checks.slice(1) },
  ])
    assert.throws(() => createRepairReview(result(2), ["omit"], () => false).record(input));
  for (const key of ["outcome", "coverage"]) {
    const trial = result(0);
    trial.checks[0][key] = key === "coverage" ? 15 : "unknown";
    assert.throws(() => createRepairReview(result(2), ["omit"], () => false).record(trial));
  }
  assert.throws(
    () => createRepairReview({ ...result(1), protectedRevision: "" }, ["omit"], () => false),
    /protected/i,
  );
  assert.throws(() => createRepairReview(result(1), ["omit", "omit"], () => false), /control/i);
  assert.throws(() => createRepairReview(result(0), ["omit"], () => false), /baseline/i);
  assert.throws(
    () => createRepairReview({ ...result(1), caught: [] }, ["omit"], () => false),
    /control/i,
  );
});

void test("a manual stop before a write remains latched and a repaired trial cannot be reopened", () => {
  let stopped = false;
  const review = createRepairReview(result(2), ["omit"], () => stopped);
  stopped = true;
  assert.throws(() => review.guard(), /operator/i);
  stopped = false;
  assert.throws(() => review.record(result(0)), /operator/i);
  const repaired = createRepairReview(result(2), ["omit"], () => false);
  assert.equal(repaired.record(result(0)), "accepted");
  assert.throws(() => repaired.guard(), /accepted/i);
});

void test("two unchanged attempts or three improving failures stop before a further candidate", () => {
  const flat = createRepairReview(result(2), ["omit"], () => false);
  assert.equal(flat.record(result(2)), "retry");
  assert.equal(flat.record(result(2)), "stalled");
  assert.throws(() => flat.guard(), /stalled/);
  const better = createRepairReview(result(4), ["omit"], () => false);
  assert.equal(better.record(result(3)), "retry");
  assert.equal(better.record(result(2)), "retry");
  assert.equal(better.record(result(1)), "exhausted");
  assert.throws(() => better.guard(), /exhausted/);
  const worse = createRepairReview(result(1), ["omit"], () => false);
  assert.throws(() => worse.record(result(2)), /regress/i);
});
