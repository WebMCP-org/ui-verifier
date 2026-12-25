import { test } from "node:test";
import assert from "node:assert/strict";
import { checkQuantityModel, replayQuantity } from "../src/behavior/quantity.ts";

function step(state, action) {
  const next = { ...state };
  if (action === "disable") next.disabled = true;
  if (action === "enable") next.disabled = false;
  if (action === "reset") next.quantity = 0;
  if (!state.disabled && action === "increment" && state.quantity < 2) next.quantity++;
  if (!state.disabled && action === "decrement" && state.quantity > 0) next.quantity--;
  return { ...next, stored: next.quantity };
}

void test("a stale reset has a shortest counterexample, and closure checks all repaired edges", () => {
  const failure = checkQuantityModel((state, action) =>
    action === "reset" ? { ...state, quantity: 0 } : step(state, action),
  );
  assert.equal(failure.outcome, "fail");
  assert.deepEqual(failure.steps, ["increment", "reset"]);
  assert.deepEqual(failure.witness.after, { quantity: 0, stored: 1, disabled: false });
  const fixed = checkQuantityModel(step);
  assert.equal(fixed.outcome, "pass");
  assert.deepEqual(fixed.coverage, { states: 6, transitions: 30, representable: 18 });
  assert.equal(checkQuantityModel(step, 1).outcome, "unknown");
  assert.equal(checkQuantityModel((state) => state).outcome, "fail");
});

void test("a duplicate entry fails independently of the displayed value and driver cleanup always runs", async () => {
  let disposed = false;
  const driver = {
    start() {},
    act() {},
    dispose() {
      disposed = true;
    },
    read() {
      return { quantity: 0, disabled: false, entries: ["0", "0"] };
    },
  };
  const result = await replayQuantity(driver, "double", []);
  assert.equal(result.find((r) => r.ruleId === "FC01").outcome, "fail");
  assert.equal(result.find((r) => r.ruleId === "FC02").outcome, "unknown");
  assert.ok(disposed);
  const missing = await replayQuantity({ ...driver, read() {} }, "missing");
  assert.ok(missing.every((f) => f.outcome === "unknown"));
});
