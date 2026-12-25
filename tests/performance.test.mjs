import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSelection, compareLatency, distribution } from "../src/performance/latency.ts";

void test("the subscriber budget is checked on an independent selection, never inferred from DOM mutation counts", () => {
  const before = { query: "", tenant: "A" };
  const after = { ...before, query: "a" };
  const run = (select, next = after) =>
    checkSelection({
      subject: "sidebar",
      before,
      after: next,
      dependencies: ["tenant"],
      select,
      subscribers: ["Sidebar", "Row 1"],
      limit: 0,
    });
  const broad = run((s) => s);
  assert.deepEqual(
    broad.map((f) => f.outcome),
    ["fail", "fail"],
  );
  assert.deepEqual(broad[0].witness.changed, ["query"]);
  assert.equal(broad[1].coverage.invalidated, 2);
  assert.deepEqual(
    run((s) => s.tenant).map((f) => f.outcome),
    ["pass", "pass"],
  );
  assert.equal(run((s) => ({ tenant: s.tenant }))[0].outcome, "fail");
  assert.equal(run((s) => s, before)[0].outcome, "unknown");
  assert.equal(run((s) => s, { ...after, tenant: "B" })[0].outcome, "unknown");
});

void test("nearest rank p95, even median and alternation are explicit, noisy or incomplete comparisons remain advisory", () => {
  const values = Array.from({ length: 30 }, (_, i) => 30 - i);
  assert.deepEqual(distribution(values), { count: 30, median: 15.5, p95: 29 });
  assert.equal(values[0], 30);
  assert.throws(() => distribution([]));
  assert.throws(() => distribution([NaN]));
  const empty = [];
  empty.length = 4;
  assert.throws(() => distribution(empty), /finite samples/);
  assert.equal(distribution([Number.MAX_VALUE]).median, Number.MAX_VALUE);
  const paired = (delay) =>
    values.map((v, i) => ({
      first: i % 2 ? "candidate" : "base",
      base: v,
      candidate: v + delay(i),
    }));
  const flat = paired(() => 0);
  const slower = paired(() => 4);
  const interrupted = flat.slice(0, 29);
  interrupted.length = 30;
  const incomplete = compareLatency("pilot", interrupted, 2);
  assert.equal(incomplete.outcome, "unknown");
  assert.equal(incomplete.coverage.pairs, 29);
  const gap = flat.slice();
  gap[31] = flat[1];
  assert.equal(compareLatency("pilot", gap, 2).outcome, "unknown");
  assert.equal(compareLatency("pilot", slower).outcome, "unknown");
  assert.equal(compareLatency("pilot", slower, 2).outcome, "fail");
  assert.equal(compareLatency("pilot", flat, 2).outcome, "pass");
  assert.equal(compareLatency("pilot", flat.slice(0, 6), 2).outcome, "unknown");
  assert.equal(
    compareLatency(
      "pilot",
      paired((i) => (i % 2 ? 10 : 0)),
      2,
    ).outcome,
    "unknown",
  );
  assert.equal(
    compareLatency(
      "pilot",
      slower.map((p) => ({ ...p, first: "base" })),
      2,
    ).outcome,
    "unknown",
  );
  assert.equal(
    compareLatency("pilot", [{ ...flat[0], candidate: NaN }, ...flat.slice(1)], 2).outcome,
    "unknown",
  );
});
