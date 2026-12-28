// Compare the packed checker with Lean and a per-step oracle. Unlike the
// observed logs, effects in the test grid are deltas, never accumulated.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkActionTrace } from "@mcp-b/ui-verifier/behavior/actions";

const file = fileURLToPath(new URL("ActionHistory.lean", import.meta.url));
const lines = execFileSync("lean", ["-DwarningAsError=true", "--run", file], {
  encoding: "utf8",
  timeout: 60_000,
})
  .trimEnd()
  .split("\n");
const results = lines.pop();
assert.match(results, /^[01]+$/);
assert.deepEqual(lines, [
  "'ActionHistory.accepted_iff_every_prefix' depends on axioms: [propext, Quot.sound]",
  "'ActionHistory.last_log_is_insufficient' does not depend on any axioms",
]);

const records = ["A", "B"];
const decisions = [
  [null, undefined],
  ...records.flatMap((target) => records.map((displayed) => [target, displayed])),
];
const bursts = [
  [],
  ...records.map((id) => [id]),
  ...records.flatMap((a) => records.map((b) => [a, b])),
];
const cases = decisions.flatMap(([target, displayed]) =>
  bursts.map((effects) => ({ target, displayed, effects })),
);
assert.equal(results.length, cases.length ** 3);

function valid({ target, displayed, effects }) {
  return target === null
    ? effects.length === 0
    : displayed === target && effects.length === 1 && effects[0] === target;
}
let index = 0;
let accepted = 0;
for (const first of cases)
  for (const second of cases)
    for (const third of cases) {
      const rows = [first, second, third];
      const plan = {
        records,
        steps: rows.map(({ target }, i) => ({ action: "Step " + (i + 1), target })),
      };
      const observations = rows.map(({ displayed }, i) => ({
        displayed,
        effects: rows.slice(0, i + 1).flatMap((row) => row.effects),
      }));
      const expected = rows.every(valid);
      const actual = checkActionTrace("Decisions", plan, observations);
      if (
        (results[index] === "1") !== expected ||
        actual.outcome !== (expected ? "pass" : "fail")
      ) {
        assert.fail(JSON.stringify({ plan, observations, expected, lean: results[index], actual }));
      }
      if (expected) accepted++;
      index++;
    }
assert.equal(accepted, 27);
console.log(
  "ST08 matched Lean and the per-step effect oracle for all " + index + " action histories.",
);
