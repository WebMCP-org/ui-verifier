import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hasCollections } from "../src/dashboard/snapshot.ts";
import { collectHealth } from "../src/health/report.ts";
import { policyInput } from "../src/policy/revision.ts";
import { exitCode, report } from "../src/policy/report.ts";

const activation = policyInput({
  name: "keyboard-activation",
  version: "1.0.0",
  definitions: [
    {
      id: "AX07",
      version: "1.0.0",
      claim: "Keep focus",
      remedy: "Move focus",
      owner: "component",
      category: "Accessibility",
      adapter: "browser",
    },
  ],
  rules: { AX07: "error" },
});
const options = {
  books: ["shop", "other"],
  files: [
    {
      path: "Order.stories.ts",
      owner: "shop",
      text: 'export default { title: "Order" }; export const Edit={}; export const Review={};',
    },
  ],
  storyBook: () => "shop",
  styles: { role: () => undefined, tokenPrefix: "--test-" },
};
const { revision } = collectHealth(options);
function row(id, outcomes, controls = outcomes.length) {
  const findings = outcomes.map((outcome, index) => ({
    ruleId: "AX07",
    method: "browser",
    outcome,
    subject: "sensitive label",
    scope: "activation",
    summary: outcome === "fail" ? "Focus was lost." : "Activation result.",
    ...(controls > 0 && { coverage: { position: index + 1, available: controls } }),
    ...(outcome === "fail" && { witness: { clickBeforeKey: true, other: "sensitive trace" } }),
  }));
  const checked = controls ? outcomes.length : 0;
  return report(
    { storyId: id, runId: "run-" + id, inputRevision: "input" },
    activation.policy,
    activation.revision,
    findings,
    {
      theme: "light",
      width: 390,
      height: 800,
      browser: "Chromium 123",
      stage: controls ? "initial" : "unconfirmed",
      selection: "sample",
      key: "Enter",
      settleMs: 250,
      escape: "auto",
      selector: "custom",
      fixedTime: "2026-01-01T00:00:00.000Z",
      controls,
      checked,
      skipped: controls - checked,
    },
  );
}
function scan(
  reports = [row("order--edit", ["pass", "fail"], 3), row("order--review", ["error"], 0)],
) {
  const counts = { pass: 0, fail: 0, unknown: 0, error: 0, not_applicable: 0 };
  const findings = reports.flatMap((r) => r.findings);
  for (const finding of findings) counts[finding.outcome]++;
  const total = (key) => reports.reduce((n, r) => n + r.environment[key], 0);
  return {
    schemaVersion: 1,
    book: "shop",
    revision,
    reports,
    controls: total("controls"),
    checked: total("checked"),
    skipped: total("skipped"),
    exitCode: exitCode(findings),
    counts,
  };
}
function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), "keyboard-health-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return {
    save: (name, value) => writeFileSync(join(folder, name), JSON.stringify(value)),
    collect: (...keyboard) => collectHealth({ ...options, evidence: { folder, keyboard } }),
  };
}

void test("Health accepts a current keyboard scan and keeps replays separate from blocked stories", (t) => {
  const { save, collect } = fixture(t);
  assert.ok(!Object.hasOwn(collect(), "keyboard"));
  save("results.json", scan());
  const health = collect("results.json", "./results.json");
  assert.ok(hasCollections(health));
  assert.equal(health.keyboard.length, 1);
  const run = health.keyboard[0];
  assert.equal(run.book, "shop");
  assert.equal(run.selector, "custom");
  assert.deepEqual(run.stories, [
    {
      id: "order--edit",
      controls: 3,
      skipped: 1,
      passed: 1,
      issues: [{ position: 2, outcome: "fail", summary: "Focus was lost.", clickBeforeKey: true }],
    },
    {
      id: "order--review",
      controls: 0,
      skipped: 0,
      passed: 0,
      issues: [{ outcome: "error", summary: "Activation result." }],
    },
  ]);
  assert.ok(!JSON.stringify(run).includes("sensitive"));
  assert.ok(!JSON.stringify(run).includes("policy"));
});

void test("variant evidence must include a check in every story with eligible controls", (t) => {
  const { save, collect } = fixture(t);
  const data = scan();
  for (const report of data.reports) report.environment.selection = "variants";
  save("variants", data);
  const health = collect("variants");
  assert.equal(health.keyboard[0].selection, "variants");
  assert.ok(hasCollections(health));
  const story = health.keyboard[0].stories[0];
  story.skipped = story.controls;
  story.passed = 0;
  story.issues = [];
  assert.equal(hasCollections(health), false);
  health.keyboard[0].selection = "sample";
  assert.ok(hasCollections(health));
});

void test("missing, stale and invalid files cannot borrow passes from a fresh run", (t) => {
  const { save, collect } = fixture(t);
  save("old", { ...scan(), revision: "older" });
  save("partial", null);
  save("now", scan([row("order--edit", ["pass"])]));
  const health = collect("old", "missing", "now", "partial");
  assert.ok(hasCollections(health));
  assert.deepEqual(
    health.keyboard.map((r) => r.unavailable ?? r.stories[0].passed),
    ["older", "missing", 1, "invalid"],
  );
});

void test("reject inconsistent identity, settings, totals and repeated keyboard targets", (t) => {
  const { save, collect } = fixture(t);
  for (const [what, change] of Object.entries({
    unstamped: (r) => delete r.revision,
    book: (r) => (r.book = "other"),
    unrelatedStory: (r) => (r.reports[0].storyId = "order--gone"),
    duplicateStory: (r) => (r.reports[1].storyId = "order--edit"),
    policy: (r) => (r.reports[1].policyRevision = "another"),
    selection: (r) => (r.reports[1].environment.selection = "variants"),
    scenario: (r) => (r.reports[1].environment.theme = "dark"),
    unconfirmed: (r) => (r.reports[0].environment.stage = "unconfirmed"),
    selector: (r) => r.reports.forEach((s) => (s.environment.selector = "button")),
    excess: (r) => r.reports[0].environment.checked++,
    counts: (r) => (r.counts.fail = 0),
    exit: (r) => (r.exitCode = 0),
    skipped: (r) => r.skipped++,
    repeated: (r) => (r.reports[0].findings[1].coverage.position = 1),
    position: (r) => (r.reports[0].findings[0].coverage.position = 4),
    wrongTotal: (r) => (r.reports[0].findings[0].coverage.available = 2),
    noCoverage: (r) => delete r.reports[0].findings[0].coverage,
    unsupported: (r) => (r.reports[0].findings[0].method = "source"),
    clock: (r) => r.reports.forEach((s) => (s.environment.fixedTime = "2026-01-01 && ignored")),
  })) {
    const data = scan();
    change(data);
    save("sample", data);
    assert.deepEqual(collect("sample").keyboard, [{ unavailable: "invalid" }], what);
  }
});

void test("invalid refreshed keyboard summaries cannot replace a working snapshot", (t) => {
  const { save, collect } = fixture(t);
  save("sample", scan());
  const data = collect("sample");
  for (const change of [
    (run) => (run.revision = "stale"),
    (run) => (run.key = "Enter && ignored"),
    (run) => (run.width = -1),
    (run) => (run.settleMs = 0.5),
    (run) => (run.selection = "control"),
    (run) => run.stories[0].passed++,
    (run) => (run.stories[0].issues[0].position = 0),
    (run) => (run.stories[1].issues[0].outcome = "fail"),
    (run) => (run.stories[0].issues[0].summary = ""),
    (run) => (run.unavailable = "older"),
  ]) {
    const copy = structuredClone(data);
    change(copy.keyboard[0]);
    assert.equal(hasCollections(copy), false);
  }
  assert.ok(hasCollections(data));
});
