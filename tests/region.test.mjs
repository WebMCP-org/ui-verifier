import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRegion } from "../src/performance/region.ts";
import {
  recordStep,
  screenEvidence,
  trackCommits,
  validateScreen,
} from "../src/storybook/screen.ts";
import { collect } from "../src/storybook/inputs.ts";
import { isReport, report } from "../src/policy/report.ts";
import { recommended } from "../src/policy/recommended.ts";

const plan = {
  kind: "render",
  name: "Change the price",
  region: "Note",
  control: "Order",
  maxCommits: 0,
};
const check = (observation, config = plan) => checkRegion(config.name, config, observation);
function mounted(observer = trackCommits(plan)) {
  observer.onRender(plan.control, "mount", 2);
  observer.onRender(plan.region, "mount", 1);
  return observer;
}

function measure(change = () => {}) {
  const observer = mounted();
  let anchor = { isConnected: true };
  const finish = observer.begin(() => anchor);
  observer.onRender(plan.control, "update", 2);
  change(observer.onRender, anchor, (next) => {
    anchor = next;
  });
  return finish(true);
}

void test("count only the selected boundary inside the action, including zero-duration nested work", () => {
  const { begin, onRender } = mounted();
  onRender(plan.region, "update", 9);
  const anchor = { isConnected: true };
  const find = () => anchor;
  const finish = begin(find);
  assert.throws(() => begin(find), /previous/);
  onRender("Elsewhere", "update", 4);
  onRender(plan.control, "update", 0);
  onRender(plan.control, "nested-update", 1);
  const first = finish(true);
  const second = begin(find);
  assert.throws(() => finish(true), /already/);
  onRender(plan.region, "nested-update", 0);
  onRender(plan.control, "update", 1);
  const extra = second(true);
  onRender(plan.region, "update", 5);
  assert.equal(check(first).outcome, "pass");
  assert.equal(first.controlCommits, 2);
  assert.equal(first.commits, 0);
  assert.equal(check(extra).outcome, "fail");
  assert.equal(extra.commits, 1);
  assert.equal(extra.renderMs, 0);
  assert.equal(check(extra, { ...plan, maxCommits: 1 }).outcome, "pass");
  assert.equal(
    check(
      measure((emit) => {
        emit(plan.region, "update", 2.5);
        emit(plan.region, "nested-update", 0.75);
      }),
    ).coverage.renderMs,
    3.25,
  );
});

void test("require both mounts, a live anchor, a measured control update and a confirmed UI change", () => {
  for (const ids of [[], [plan.region], [plan.control], ["other", plan.control]]) {
    const observer = trackCommits(plan);
    for (const id of ids) observer.onRender(id, "mount", 1);
    const input = { isConnected: true };
    const finish = observer.begin(() => input);
    observer.onRender(plan.control, "update", 1);
    assert.equal(check(finish(true)).outcome, "unknown");
  }
  const observer = mounted();
  const noInput = observer.begin(() => null);
  observer.onRender(plan.control, "update", 1);
  assert.equal(check(noInput(true)).outcome, "unknown");
  const input = { isConnected: true };
  const silent = observer.begin(() => input);
  assert.equal(check(silent(true)).outcome, "unknown");
  const unchanged = observer.begin(() => input);
  observer.onRender(plan.control, "update", 1);
  assert.equal(check(unchanged(false)).outcome, "unknown");
  for (const args of [
    [plan.control, "mount", 3],
    [plan.region, "update", NaN],
    [plan.control, "other", 0],
  ]) {
    assert.equal(check(measure((emit) => emit(...args))).outcome, "unknown");
  }
});

void test("a budget never permits remounting or losing the tracked element", () => {
  const relaxed = { ...plan, maxCommits: 3 };
  for (const change of [
    (emit) => emit(plan.region, "mount", 1),
    (_, anchor) => {
      anchor.isConnected = false;
    },
    (_, __, replace) => replace({ isConnected: true }),
  ]) {
    const finding = check(measure(change), relaxed);
    assert.equal(finding.outcome, "fail");
    assert.match(finding.summary, /remounted/);
  }
  assert.equal(check(measure((_, __, replace) => replace(null))).outcome, "unknown");
});

void test("declared identities and well-formed counts are necessary to interpret a measurement", () => {
  assert.deepEqual(validateScreen([plan]), [{ name: plan.name, rule: "commits" }]);
  for (const patch of [
    { region: plan.control },
    { region: "" },
    { control: "  " },
    { control: 3 },
    { maxCommits: -1 },
    { maxCommits: 1.5 },
    { maxCommits: Infinity },
    { maxCommits: undefined },
  ]) {
    const invalid = { ...plan, ...patch };
    assert.throws(() => trackCommits(invalid), /distinct region/);
    assert.throws(() => validateScreen([invalid]), /distinct region/);
    assert.equal(check({}, invalid).outcome, "error");
  }
  const good = measure();
  for (const patch of [
    { region: "other" },
    { control: "other" },
    { retained: "true" },
    { changed: 1 },
    { commits: -1 },
    { commits: 0.5 },
    { mounts: 1 },
    { commits: undefined },
    { renderMs: Infinity },
    { renderMs: 2 },
    { controlCommits: 0 },
    { ready: undefined },
  ])
    assert.equal(check({ ...good, ...patch }).outcome, "unknown");
});

void test("the configured policy can tighten the story limit without accepting a verdict or exporting the draft", async () => {
  const reports = [];
  const reporting = {
    addReport: (item) => {
      reports.push(item);
    },
  };
  const step = { ...plan, maxCommits: 1 };
  const observation = measure((emit) => emit(plan.region, "update", 0.02));
  const recorded = await recordStep(reporting, step, { ...observation, draft: "sensitive" });
  assert.equal(recorded.outcome, "pass");
  assert.doesNotMatch(JSON.stringify(reports), /sensitive/);
  reports[0].result.outcome = "pass";
  reports[0].result.data.maxCommits = 100;
  reports[0].result.data.text = "sensitive";
  const identity = { storyId: "checkout--extra", inputRevision: "build", runId: "attempt" };
  function execute(commits, samples = reports) {
    const { defaults } = collect(
      {
        targets: { [identity.storyId]: { screen: [step] } },
        preset: { name: "shop", version: "1.0.0", extends: [recommended], rules: { commits } },
      },
      ".",
      () => {},
    );
    const evidence = screenEvidence([step], samples, true, defaults.policy.rules.commits.limit);
    const output = report(identity, defaults.policy, defaults.revision, evidence, {
      stage: "played",
    });
    assert.ok(isReport(output));
    assert.doesNotMatch(JSON.stringify(output), /sensitive/);
    return output;
  }
  const optional = execute({ limit: 0 });
  assert.equal(optional.findings[0].severity, "warn");
  assert.equal(optional.findings[0].outcome, "fail");
  assert.equal(optional.exitCode, 0);
  const required = { limit: 0, severity: "error" };
  assert.equal(execute(required).exitCode, 1);
  assert.equal(execute(required, []).exitCode, 2);
  assert.equal(execute(required, [...reports, ...reports]).exitCode, 3);
  assert.equal(execute("off").findings[0].outcome, "not_applicable");
  const [stricter] = screenEvidence([plan], reports, true, 12);
  assert.equal(stricter.coverage.limit, 0);
  assert.equal(stricter.outcome, "fail");
});
