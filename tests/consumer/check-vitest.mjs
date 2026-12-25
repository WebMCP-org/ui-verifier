import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareBaseline, requiredCases, summarize } from "@mcp-b/ui-verifier/vitest/results";
const cases = requiredCases({
  surfaces: ["cart"],
  environments: [{ id: "reset" }],
  controls: ["stale entry"],
});
function report(name, code) {
  const raw = JSON.parse(readFileSync(name + ".json", "utf8"));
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
  skipped = report("skipped", 0);
assert.equal(stale.result.status, "failed");
assert.equal(fixed.result.status, "passed");
assert.equal(skipped.result.status, "incomplete");
assert.throws(() => compareBaseline(stale, skipped, cases), /incomplete run/);
assert.deepEqual(compareBaseline(stale, fixed, cases), {
  resolved: ["cart / reset"],
  regressed: [],
});
