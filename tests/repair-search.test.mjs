import assert from "node:assert/strict";
import { test } from "node:test";
import { checkQuantityModel } from "../src/behavior/quantity.ts";
import { counter, sources } from "./consumer/orders/counter.ts";
import { predict, propose } from "./consumer/orders/repair-search.ts";

void test("the Orders search keeps every earlier example across all 27 entry configurations", () => {
  const attempts = [];
  for (const increment of sources) {
    for (const decrement of sources) {
      for (const reset of sources) {
        let writes = { increment, decrement, reset };
        const examples = [];
        const visited = new Set();
        // Measure the search independently of the shorter review budget.
        for (;;) {
          const key = JSON.stringify(writes);
          assert.ok(!visited.has(key), "Repeated proposal " + key);
          visited.add(key);
          const finding = checkQuantityModel(counter(writes));
          if (finding.outcome === "pass") break;
          const { steps, witness } = finding;
          const { quantity, stored } = witness.after;
          examples.push({ steps, displayed: quantity, submitted: String(stored) });
          const candidate = propose(writes, examples);
          assert.deepEqual(
            Object.keys(writes).filter((k) => writes[k] !== candidate[k]),
            [steps.at(-1)],
          );
          for (const example of examples) {
            assert.equal(predict(candidate, example.steps).stored, example.displayed);
          }
          writes = candidate;
        }
        attempts.push(examples.length);
      }
    }
  }
  assert.equal(attempts.length, 27);
  assert.equal(attempts.filter((n) => n === 0).length, 2);
  assert.equal(attempts.filter((n) => n > 3).length, 2);
});

void test("conflicting observation histories stop the search", () => {
  const steps = ["increment"];
  assert.throws(
    () =>
      propose({ increment: "previous", decrement: "zero", reset: "zero" }, [
        { steps, displayed: 0, submitted: "1" },
        { steps, displayed: 1, submitted: "0" },
      ]),
    /No permitted write/,
  );
});
