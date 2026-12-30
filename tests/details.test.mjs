import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDetails, detailSchedules } from "../src/behavior/details.ts";
import { proveDetailGate } from "../src/lean/details.ts";
import { recommended } from "../src/policy/recommended.ts";
import { report } from "../src/policy/report.ts";
import { resolvePolicy } from "../src/policy/resolve.ts";
import { recordStep, screenEvidence, validateScreen } from "../src/storybook/screen.ts";

const visits = [
  { record: "A", request: "first" },
  { record: "B", request: "middle" },
  { record: "A", request: "return" },
];
const reply = (request) => ({ type: "reply", request });
const events = [
  ...visits.map((visit) => ({ type: "open", ...visit })),
  reply("return"),
  reply("middle"),
  reply("first"),
];
const plan = { kind: "details", name: "Return to A", events };
const rows = events.map((event, index) => ({
  event,
  selected: index === 1 ? "B" : "A",
  detail: index < 3 ? null : "return",
}));
const check = (observed, steps = events) => checkDetails(plan.name, { events: steps }, observed);
const change = (i, fields) => rows.with(i, { ...rows[i], ...fields });

void test("each visit clears its detail and only its own reply can supply it", () => {
  const ok = check(rows);
  assert.equal(ok.outcome, "pass");
  assert.equal(ok.coverage.checkpoints, 6);
  const stale = check(change(5, { detail: "first" }));
  assert.equal(stale.outcome, "fail");
  assert.deepEqual(stale.witness, {
    checkpoint: 6,
    selected: "A",
    current: "return",
    detail: "first",
  });
  assert.deepEqual(stale.steps.at(-1), "Deliver first");
  assert.match(check(change(3, { detail: null })).summary, /missing/);
  assert.match(check(change(4, { selected: "B", detail: undefined })).summary, /selection/);
  const transient = check(change(2, { detail: "first" }));
  assert.equal(transient.outcome, "fail");
  assert.equal(transient.witness.checkpoint, 3);
  assert.equal(transient.expected, "pending");
});

void test("a required return visit blocks stale or missing details unless the project opts out", () => {
  const run = (observations, rules = {}) => {
    const policy = resolvePolicy({ name: "shop", version: "1", extends: [recommended], rules });
    const id = { storyId: "order--return-visit", runId: "one", inputRevision: "story" };
    return report(id, policy, "policy", [check(observations)], {}).exitCode;
  };
  const stale = change(5, { detail: "first" });
  assert.equal(run(rows), 0);
  assert.equal(run(stale), 1);
  assert.equal(run([]), 2);
  assert.equal(run(stale, { AS03: "warn" }), 0);
});

void test("only an observed cancellation of an earlier request can replace delivery", () => {
  const cancel = { type: "cancel", request: "middle" };
  const cancelled = events.with(4, cancel);
  assert.equal(check(change(4, { event: cancel }), cancelled).outcome, "pass");
  assert.equal(check(change(4, { event: cancel })).outcome, "unknown");
  assert.equal(check(rows, cancelled).outcome, "unknown");
  assert.equal(check(change(4, { event: cancel, detail: null }), cancelled).outcome, "fail");
  assert.equal(check(rows, events.with(3, { type: "cancel", request: "return" })).outcome, "error");
});

void test("unconfirmed events, unobserved pending states and unknown fixture IDs stay unknown", () => {
  for (const observed of [
    [],
    rows.slice(0, 5),
    change(0, { detail: undefined }),
    change(0, { event: undefined }),
    change(1, { event: { ...events[1], record: "A" } }),
    change(4, { event: reply("first") }),
    change(4, { selected: "private" }),
    change(5, { detail: "private" }),
    rows.with(4, null),
  ]) {
    const finding = check(observed);
    assert.equal(finding.outcome, "unknown");
    assert.doesNotMatch(JSON.stringify(finding), /private/);
  }
});

void test("a malformed plan never earns a pass", () => {
  const sparse = [];
  sparse.length = 2;
  for (const steps of [
    null,
    [],
    [reply("a")],
    events.slice(0, 5),
    events.with(0, events[1]),
    events.with(0, null),
    events.with(0, { ...events[0], record: " " }),
    events.with(1, { ...events[1], request: " " }),
    events.with(5, { type: "unknown", request: "first" }),
    events.with(4, events[3]),
    sparse,
  ]) {
    assert.equal(check([], steps).outcome, "error");
    assert.throws(() => validateScreen([{ ...plan, events: steps }]), /unique request/);
  }
  assert.equal(check([...rows, rows[0]]).outcome, "error");
  for (const invalid of [[], sparse, [visits[1], visits[1]], [{ request: "a", record: "" }]]) {
    assert.throws(() => detailSchedules(invalid), /distinct request/);
    assert.throws(() => proveDetailGate("invalid", invalid, () => false), /distinct request/);
  }
  assert.throws(() => proveDetailGate("invalid", visits, () => 1), /boolean/);
});

void test("schedules preserve the open order and contain each legal interleaving once", () => {
  for (const [count, total] of [
    [1, 1],
    [2, 3],
    [3, 15],
    [4, 105],
  ]) {
    const input = Array.from({ length: count }, (_, i) => ({ request: String(i), record: "same" }));
    const schedules = [...detailSchedules(input)];
    assert.equal(schedules.length, total);
    assert.equal(new Set(schedules.map((schedule) => JSON.stringify(schedule))).size, total);
    for (const schedule of schedules) {
      assert.deepEqual(
        schedule.filter((e) => e.type === "open").map((e) => e.request),
        input.map((v) => v.request),
      );
      assert.equal(check([], schedule).outcome, "unknown");
    }
  }
  const mutable = visits.map((v) => ({ ...v, secret: true }));
  const generator = detailSchedules(mutable);
  mutable[0].request = "mutated";
  const first = generator.next().value;
  assert.deepEqual(first[0], events[0]);
  first[0].record = "changed";
  assert.deepEqual(generator.next().value[0], events[0]);
});

void test("a named screen step keeps only fixture labels and is checked against the target schedule", async () => {
  const observed = change(5, {
    event: { ...events[5], body: "private" },
    detail: "private",
    draft: "private",
  });
  const reports = [];
  const reporting = {
    addReport: (report) => {
      reports.push(report);
    },
  };
  const recorded = await recordStep(reporting, plan, observed);
  assert.equal(recorded.outcome, "unknown");
  assert.doesNotMatch(JSON.stringify(reports), /private/);
  reports.length = 0;
  await recordStep(reporting, plan, rows);
  const evaluate = (target) => screenEvidence([target], reports, true)[0];
  assert.equal(evaluate(plan).outcome, "pass");
  assert.equal(evaluate(plan).method, "browser");
  assert.equal(evaluate(plan).ruleId, "AS03");
  assert.equal(
    evaluate({ ...plan, events: events.with(4, events[5]).with(5, events[4]) }).outcome,
    "unknown",
  );
  assert.equal(screenEvidence([plan], reports, false)[0].outcome, "unknown");
  assert.equal(screenEvidence([plan], [...reports, ...reports], true)[0].outcome, "error");
});
