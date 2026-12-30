import assert from "node:assert/strict";
import { test } from "node:test";
import { assessEarlyClick, assessPress } from "../src/behavior/press.ts";
import { pressTiming } from "../src/runner/press.ts";
import { selectPresses } from "../src/runner/press-controls.ts";
import { focusCommand } from "../src/commands/focus.ts";

void test("the CLI rejects contradictory sampling modes before loading the build", async () => {
  await assert.rejects(
    focusCommand("unused", ["--sample", "--sample-variants"]),
    /Choose --sample or --sample-variants/,
  );
});

void test("the wider sample keeps every first occurrence and adds at most one repeat per story", () => {
  // Cover all sequences of up to five controls with three possible identities,
  // including an occurrence seen in an earlier story of the same component.
  function check(nodes) {
    const prior = ["next"];
    const all = nodes.map(({ signature }, i) => ({ position: i + 1, signature }));
    assert.deepEqual(selectPresses("same--story", nodes), all);
    const first = all.filter(
      ({ signature }, i) =>
        !prior.includes(signature) && all.findIndex((t) => t.signature === signature) === i,
    );
    const options = () => ({ seen: new Set(prior), variants: true });
    const wider = options();
    const actual = selectPresses("same--story", nodes, wider);
    assert.deepEqual(selectPresses("same--story", nodes, { seen: new Set(prior) }), first);
    assert.deepEqual(actual.slice(0, first.length), first);
    assert.deepEqual(actual, selectPresses("same--story", nodes, options()));
    assert.equal(actual.length, Math.min(first.length + 1, nodes.length));
    assert.equal(new Set(actual.map((t) => t.position)).size, actual.length);
    assert.deepEqual(wider.seen, new Set([...prior, ...nodes.map((t) => t.signature)]));
    for (const target of actual) {
      assert.deepEqual(selectPresses("same--story", nodes, { control: target.position }), [target]);
    }
    if (nodes.length < 5)
      for (const signature of ["next", "edit", "save"]) check([...nodes, { signature }]);
  }
  check([]);
});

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
