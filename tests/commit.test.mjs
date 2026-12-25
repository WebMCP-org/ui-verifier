import { test } from "node:test";
import assert from "node:assert/strict";
import { commitEvidence, validateCommits } from "../src/behavior/commits.ts";

const streams = [
  ["input", "change"],
  ["x-input", "x-change"],
];
const samples = ["x-input", "input", "x-change", "change"].map((name) => ({
  name,
  entries: 1,
  matches: true,
}));
const check = (events, settled = true) => commitEvidence("quantity", streams, { events, settled });
void test("a correct final render cannot erase a stale synchronous form entry", () => {
  const result = check(samples.map((s, i) => (i ? s : { ...s, entries: 0, matches: false })));
  assert.deepEqual(
    result.map((f) => [f.ruleId, f.outcome]),
    [
      ["EV02", "pass"],
      ["EV04", "pass"],
      ["FC01", "fail"],
    ],
  );
  assert.deepEqual(result[2].witness.first, { name: "x-input", entries: 0, matches: false });
  assert.equal(result[2].witness.settled, true);
  assert.equal(check(samples, false)[2].outcome, "fail");
});
void test("count each public channel independently and reject missing or reversed commits", () => {
  assert.ok(check(samples).every((f) => f.outcome === "pass"));
  assert.equal(check(samples.toReversed())[1].outcome, "fail");
  assert.equal(check(samples.slice(1))[0].outcome, "fail");
  assert.equal(check([...samples, samples[1]])[0].outcome, "fail");
  assert.equal(check([])[2].outcome, "unknown");
  assert.ok(commitEvidence("quantity", streams).every((f) => f.outcome === "unknown"));
  assert.throws(() => commitEvidence("quantity", [], { events: [], settled: true }), /event/i);
});

void test("empty or ambiguous edit contracts cannot silently delete the check", () => {
  const target = { form: "#edit", streams, fields: { name: { entries: [] } } };
  assert.doesNotThrow(() => validateCommits(target));
  assert.throws(() => validateCommits({ ...target, fields: {} }), /edited field/);
  assert.throws(() => validateCommits({ ...target, streams: [["input"], ["input"]] }), /distinct/);
  assert.throws(() => validateCommits({ ...target, form: " " }), /selector/);
  assert.throws(
    () => validateCommits({ ...target, fields: { name: { entries: [{}] } } }),
    /strings/,
  );
});
