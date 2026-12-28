import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrate } from "../src/policy/calibration.ts";

const pass = { id: "target", outcome: "pass", coverage: 2 };
const other = { id: "focus", outcome: "pass", coverage: 1 };
const failure = { id: pass.id, code: "stale" };
const broken = { ...pass, ...failure, outcome: "fail" };
const plan = {
  checks: [
    { id: pass.id, coverage: 2 },
    { id: other.id, coverage: 1 },
  ],
  controls: [
    { id: "ok", witness: "second", failures: [] },
    { id: "bad", witness: "first", failures: [failure] },
    { id: "blur", witness: "outside", failures: [{ id: "focus", code: "lost" }] },
  ],
};
const ok = { id: "ok", witness: "second", checks: [pass, other] };
const bad = { id: "bad", witness: "first", checks: [other, broken] };

const focus = { ...other, outcome: "fail", code: "lost" };
const blur = { id: "blur", witness: "outside", checks: [pass, focus] };

void test("the intended defect must be the reason for rejection, even for compound controls", () => {
  const report = calibrate(plan, [bad, ok, blur]);
  assert.equal(report.outcome, "pass");
  assert.deepEqual(
    report.controls.map((c) => c.verdict),
    ["allowed", "caught", "caught"],
  );
  for (const [checks, verdict] of [
    [[pass, other], "missed"],
    [[pass, focus], "wrong-reason"],
    [[{ ...broken, code: "duplicate" }, other], "wrong-reason"],
    [[broken, focus], "wrong-reason"],
  ]) {
    const result = calibrate(plan, [ok, { ...bad, checks }, blur]);
    assert.equal(result.outcome, "fail");
    assert.equal(result.controls[1].verdict, verdict);
  }
  const red = calibrate(plan, [{ ...ok, checks: bad.checks }, bad, blur]);
  assert.equal(red.outcome, "fail");
  assert.equal(red.controls[0].verdict, "false-alarm");
  const compound = structuredClone(plan);
  compound.controls[1].failures.push({ id: focus.id, code: focus.code });
  assert.equal(calibrate(compound, [ok, bad, blur]).outcome, "fail");
  assert.equal(
    calibrate(compound, [ok, { ...bad, checks: [focus, broken] }, blur]).outcome,
    "pass",
  );
});

void test("missing, duplicate, unactivated or interrupted observations are inconclusive", () => {
  const partial = [];
  partial[1] = broken;
  for (const observations of [
    undefined,
    null,
    [null],
    [ok],
    [ok, ok],
    [ok, bad, bad],
    [ok, bad, { ...bad, id: "foreign" }],
    [ok, { ...bad, witness: ok.witness }],
    [ok, { ...bad, error: "timeout" }],
    [ok, { ...bad, checks: [] }],
    [ok, { ...bad, checks: [other, other] }],
    [ok, { ...bad, checks: partial }],
    ...[
      { id: "foreign" },
      { code: "" },
      { code: undefined },
      { outcome: "pass" },
      { outcome: "unknown" },
      { outcome: "not_applicable" },
      { outcome: "error" },
      { coverage: 1 },
      { coverage: NaN },
      { coverage: Infinity },
      { coverage: 2.5 },
    ].map((change) => [ok, { ...bad, checks: [other, { ...broken, ...change }] }]),
  ])
    assert.equal(
      calibrate(plan, Array.isArray(observations) ? [...observations, blur] : observations).outcome,
      "unknown",
    );
});

void test("plans require both signs, observable distinctions and named assertions", () => {
  const [accepted, rejected] = plan.controls;
  for (const invalid of [
    { checks: [] },
    { checks: [{ ...pass, coverage: 0 }, other] },
    { checks: [pass, pass] },
    { controls: [] },
    { controls: [accepted, rejected] },
    { controls: [accepted] },
    { controls: [rejected] },
    { controls: [accepted, accepted, rejected] },
    ...[
      { id: " " },
      { witness: "second" },
      { failures: [failure, failure] },
      { failures: [{ id: "other", code: "stale" }] },
    ].map((change) => ({ controls: [accepted, { ...rejected, ...change }, plan.controls[2]] })),
  ])
    assert.throws(() => calibrate({ ...plan, ...invalid }, [ok, bad]));
});
