import assert from "node:assert/strict";
import { test } from "node:test";
import { checkProgress } from "../src/behavior/progress.ts";
import { checkEditor } from "../src/behavior/editor.ts";
import { recordStep, screenEvidence, validateScreen } from "../src/storybook/screen.ts";
import { collect } from "../src/storybook/inputs.ts";
import { isReport, report } from "../src/policy/report.ts";
import { recommended } from "../src/policy/recommended.ts";

const open = { name: "Open order", kind: "progress", held: "total", independent: "shipping" };
const edit = { name: "Update total", kind: "editor" };
const submit = {
  name: "Approve order",
  kind: "action",
  records: ["one", "two"],
  steps: [
    { action: "Approve", target: "two" },
    { action: "Repeat", target: null },
  ],
};
const complete = {
  whileHeld: { held: true, started: true, available: true },
  afterRelease: { settled: true, started: true, available: true },
};
const retained = {
  ready: true,
  changed: true,
  sameEditor: true,
  focused: true,
  sameDraft: true,
  sameSelection: true,
};
const id = { storyId: "orders--open", inputRevision: "current", runId: "attempt" };
function input(screen, rules = {}) {
  return collect(
    {
      targets: { [id.storyId]: { screen } },
      preset: { name: "demo", version: "1.0.0", extends: [recommended], rules },
    },
    ".",
    () => {},
  );
}

void test("a delayed start, a delayed display and a result lost on release are different observations", () => {
  const assess = (before, after) =>
    checkProgress(open.name, open, {
      whileHeld: { ...complete.whileHeld, ...before },
      afterRelease: { ...complete.afterRelease, ...after },
    });
  assert.equal(assess().outcome, "pass");
  assert.match(assess({ started: false, available: false }).summary, /started only after/);
  assert.match(assess({ available: false }).summary, /started in time/);
  assert.match(assess({ available: false }, { available: false }).summary, /either checkpoint/);
  assert.match(assess({}, { available: false }).summary, /lost access/);
  for (const [before, after] of [
    [{ held: false }],
    [{ started: false }],
    [{ started: undefined }],
    [{ available: undefined }],
    [{}, { settled: false }],
    [{}, { started: false }],
    [{}, { available: undefined }],
  ])
    assert.equal(assess(before, after).outcome, "unknown");
  assert.equal(checkProgress("x", { held: "one", independent: "one" }, complete).outcome, "error");
});

void test("the background update, original edit and all four comparisons must be observable", () => {
  assert.equal(checkEditor(edit.name, retained).outcome, "pass");
  for (const key of Object.keys(retained)) {
    assert.equal(checkEditor(edit.name, { ...retained, [key]: undefined }).outcome, "unknown");
    const result = checkEditor(edit.name, { ...retained, [key]: false });
    if (["changed", "ready"].includes(key)) assert.equal(result.outcome, "unknown");
    else assert.equal(result.witness.changed, key);
  }
});

void test("the target rejects malformed steps before a preview opens and invalidates a changed plan", () => {
  const sparse = [];
  sparse.length = 1;
  for (const step of [
    {},
    null,
    { ...open, name: " " },
    { ...open, name: 4 },
    { ...open, kind: "custom" },
    { ...open, held: undefined },
    { ...open, independent: open.held },
    { ...submit, records: [] },
    { ...submit, steps: [{ action: "Open", target: "unlisted" }] },
    { ...submit, steps: sparse },
  ])
    assert.throws(() => input([step]));
  for (const plan of [null, false, [], [open, open]]) assert.throws(() => input(plan));
  const revision = (screen) => input(screen).targets[id.storyId].revision;
  assert.notEqual(revision([open]), revision([{ ...open, held: "another" }]));
  assert.notEqual(revision([submit]), revision([edit]));
});

function recorder() {
  const reports = [];
  return {
    reports,
    async addReport(measurement) {
      await Promise.resolve();
      reports.push(structuredClone(measurement));
    },
  };
}

void test("each name owes one observation from play even with two steps of the same kind", async () => {
  const other = { ...edit, name: "Sidebar updated" };
  const reporting = recorder();
  const result = await recordStep(reporting, edit, retained);
  assert.equal(result.outcome, "pass");
  const [entry] = reporting.reports;
  const evaluate = (reports, played = true) => screenEvidence([edit, other], reports, played);
  const [passed, missing] = evaluate([entry]);
  assert.equal(passed.outcome, "pass");
  assert.equal(missing.outcome, "unknown");
  assert.equal(missing.subject, other.name);
  for (const [reports, played] of [
    [undefined, true],
    [[entry], false],
    [[{ ...entry, version: 2 }], true],
    [[{ ...entry, result: { ...entry.result, kind: "progress" } }], true],
    [[{ ...entry, type: "another-addon" }], true],
    [[{ ...entry, result: undefined }], true],
  ])
    assert.equal(evaluate(reports, played)[0].outcome, "unknown");
  const duplicate = evaluate([entry, entry])[0];
  assert.equal(duplicate.outcome, "error");
  assert.equal(duplicate.witness, undefined);
  assert.equal(evaluate([entry])[0].screenStep, true);
});

void test("accept only projected observations and recheck against the configured plan", async () => {
  const reporting = recorder();
  const sensitive = "sensitive fixture content";
  await recordStep(reporting, edit, { ...retained, text: sensitive });
  await recordStep(reporting, open, {
    ...complete,
    whileHeld: { ...complete.whileHeld, token: sensitive },
  });
  await recordStep(reporting, submit, [{ displayed: sensitive, effects: [sensitive] }]);
  const { reports } = reporting;
  assert.doesNotMatch(JSON.stringify(reports), /sensitive/);
  assert.deepEqual(
    reports.map((r) => r.status),
    ["passed", "passed", "warning"],
  );
  reports[0].result.data.sameDraft = false;
  reports[0].result.outcome = "pass";
  reports[0].result.data.text = sensitive;
  reports[1].result.data.whileHeld.started = "true";
  reports[2].result.data = [{ displayed: "one", effects: ["one"] }];
  reports[2].result.steps = [{ action: "Approve", target: "one" }];
  const findings = screenEvidence([edit, open, submit], reports, true);
  assert.deepEqual(
    findings.map((f) => f.outcome),
    ["fail", "unknown", "fail"],
  );
  assert.equal(findings[2].expected, "two");
  assert.doesNotMatch(JSON.stringify(findings), /sensitive/);
});

void test("step findings share the ordinary policy, missing-evidence exit code and exclusions", async () => {
  const reporting = recorder();
  await recordStep(reporting, edit, { ...retained, focused: false });
  const execute = (rules = {}, reports = reporting.reports) => {
    const { defaults } = input([edit], rules);
    return report(id, defaults.policy, defaults.revision, screenEvidence([edit], reports, true), {
      stage: "played",
    });
  };
  assert.deepEqual(validateScreen([edit]), [{ name: edit.name, rule: "ST09" }]);
  for (const [rules, reports, code] of [
    [{}, undefined, 1],
    [{}, [], 2],
    [{}, [...reporting.reports, ...reporting.reports], 3],
    [{ ST09: "warn" }, undefined, 0],
    [{ ST09: "off" }, undefined, 0],
  ]) {
    const output = execute(rules, reports);
    assert.equal(output.exitCode, code);
    assert.equal(output.findings[0].screenStep, true);
    assert.ok(isReport(output));
    output.findings[0].screenStep = "unsafe";
    assert.equal(isReport(output), false);
  }
});
