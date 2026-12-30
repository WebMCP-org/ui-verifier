import assert from "node:assert/strict";
import { test } from "node:test";
import { assessEarlyClick, assessPress } from "../src/behavior/press.ts";
import { pressTiming } from "../src/runner/press.ts";

const destinations = ["body", "hidden", "frame", "outside", "other", "trigger"];

void test("a click on focus never claims a key press or an activation pass", () => {
  for (const destination of destinations) {
    const result = assessEarlyClick(destination);
    assert.equal(result.outcome, ["body", "hidden"].includes(destination) ? "fail" : "unknown");
    assert.deepEqual(result.steps, ["Focus the control"]);
    assert.deepEqual(result.witness, { clickBeforeKey: true, destination });
  }
});

void test("no Escape result can erase lost or unobserved activation focus", () => {
  for (const key of ["Enter", "Space"]) {
    for (const afterPress of destinations) {
      for (const destination of destinations) {
        for (const closed of [false, true]) {
          for (const returned of [undefined, false, true]) {
            const trace = {
              key,
              afterPress,
              popup: "dialog",
              escape: { closed, destination, returned },
            };
            const result = assessPress(trace);
            const usable = (value) => value === "trigger" || value === "other";
            assert.equal(
              result.outcome === "pass",
              usable(afterPress) && usable(destination) && closed && returned === true,
            );
            if (afterPress === "body" || afterPress === "hidden")
              assert.equal(result.outcome, "fail");
            if (afterPress === "frame" || afterPress === "outside")
              assert.equal(result.outcome, "unknown");
          }
        }
      }
    }
  }
});

void test("ordinary transfers are valid, ambiguous or empty popups need review", () => {
  const transfer = { key: "Enter", afterPress: "other" };
  assert.equal(assessPress(transfer).outcome, "pass");
  assert.equal(assessPress({ ...transfer, popup: "multiple" }).outcome, "unknown");
  assert.equal(assessPress({ ...transfer, popup: "menu", emptyMenu: true }).outcome, "unknown");
  for (const settleMs of [1.5, -1, 400, NaN, Infinity]) {
    assert.throws(() => pressTiming({ settleMs, timeout: 400 }), /interval/);
  }
});
