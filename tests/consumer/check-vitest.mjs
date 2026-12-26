import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareBaseline, requiredCases, summarize } from "@mcp-b/ui-verifier/vitest/results";

for (const [name, expected] of [
  ["stale", "failed"],
  ["skipped", undefined],
  ["unhandled", "passed"],
  ["fixed", "passed"],
]) {
  const json = readFileSync("reports/" + name + ".json", "utf8");
  const run = JSON.parse(json);
  assert.equal(run.unlinked, expected ? 1 : 2);
  assert.equal(run.incomplete, name === "unhandled");
  if (expected) assert.equal(run.tests[0].retries, name === "stale" ? 1 : 0);
  assert.deepEqual(run.shard, { index: 1, count: 1 });
  assert.deepEqual(
    run.tests.map((t) => [t.id, t.state]),
    expected ? [["cart--reset", expected]] : [],
  );
  assert.doesNotMatch(json, /do not export|cart \/ reset|cart\.test|stale entry/);
}

const cases = requiredCases({
  surfaces: ["cart"],
  environments: [{ id: "reset" }],
  controls: ["stale entry"],
});
function report(name, code) {
  const text = readFileSync(name + ".json", "utf8");
  assert.doesNotMatch(text, /do not export/);
  const raw = JSON.parse(text);
  if (name === "unhandled") {
    assert.equal(raw.numPassedTests, 2);
    assert.match(raw.execution.unhandledErrors[0].message, /late cart rejection/);
  }
  const result = summarize(raw, { code, timedOut: false, signal: null }, cases);
  return {
    schemaVersion: 1,
    verifier: { contract: "reset" },
    environment: { node: process.version },
    result,
  };
}
const stale = report("stale", 1),
  fixed = report("fixed", 0),
  skipped = report("skipped", 0),
  unhandled = report("unhandled", 1);
assert.equal(stale.result.status, "failed");
assert.equal(fixed.result.status, "passed");
assert.equal(skipped.result.status, "incomplete");
assert.equal(unhandled.result.status, "incomplete");
assert.throws(() => compareBaseline(fixed, unhandled, cases), /incomplete run/);
assert.throws(() => compareBaseline(stale, skipped, cases), /incomplete run/);
assert.deepEqual(compareBaseline(stale, fixed, cases), {
  resolved: ["cart / reset"],
  regressed: [],
});
