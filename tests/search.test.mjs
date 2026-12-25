import assert from "node:assert/strict";
import { test } from "node:test";
import { replaySearch } from "../src/behavior/search.ts";

void test("late responses cannot replace either the visible result or the callback target", async () => {
  const outcomes = {
    stale: "fail",
    fixed: "pass",
    ignored: "unknown",
    missing: "unknown",
    crash: "error",
    sequential: "unknown",
    wrong: "fail",
    none: "fail",
    multiple: "fail",
    premature: "fail",
    unobservable: "unknown",
    teardown: "error",
  };
  for (const [mode, outcome] of Object.entries(outcomes)) {
    const pending = new Map();
    let active,
      latest,
      disposed = false;
    const row = await replaySearch(
      {
        async begin(id) {
          const reply = Promise.withResolvers();
          latest = id;
          const done = reply.promise.then(() => {
            if (mode === "stale" || latest === id) active = id;
          });
          pending.set(id, { reply, done });
          return mode !== "ignored" && !(mode === "sequential" && id === "B");
        },
        async deliver(id) {
          const { reply, done } = pending.get(id);
          reply.resolve();
          await done;
          return true;
        },
        async visible() {
          if (mode === "crash") throw new Error("private message");
          return mode === "missing" ? undefined : active;
        },
        async commit() {
          if (mode === "unobservable") return;
          const before = mode === "premature" ? [active] : [];
          const after =
            mode === "none"
              ? []
              : mode === "multiple"
                ? [active, active]
                : [mode === "wrong" ? "A" : active];
          return { before, after };
        },
        async dispose() {
          disposed = true;
          pending.clear();
          if (mode === "teardown") throw Error("private message");
        },
      },
      "results",
    );
    assert.ok(disposed);
    assert.equal(row.outcome, outcome, mode);
    if (mode === "premature") {
      assert.deepEqual(row.witness.schedule, [
        "start A",
        "start B",
        "resolve B",
        "resolve A",
        "Inspect callbacks before Enter",
      ]);
      assert.deepEqual(row.steps, row.witness.schedule);
      assert.deepEqual(row.witness.effects, ["B"]);
      assert.equal(row.witness.checkpoint, 1);
    }
    if (mode === "wrong" || mode === "fixed") {
      assert.deepEqual(row.witness.visible, ["B", "B"]);
      assert.equal(row.witness.committed, mode === "wrong" ? "A" : "B");
      assert.deepEqual(row.witness.schedule.slice(-2), ["ArrowDown", "Enter"]);
    }
    assert.ok(!JSON.stringify(row).includes("private message"));
    if (mode === "stale")
      assert.deepEqual(row.witness.schedule, ["start A", "start B", "resolve B", "resolve A"]);
  }
});
