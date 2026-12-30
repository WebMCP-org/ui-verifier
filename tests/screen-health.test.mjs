import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { collectHealth } from "../src/health/report.ts";
import { hasCollections } from "../src/dashboard/snapshot.ts";
import { screenResults } from "../src/health/screens.ts";

const id = "order--open";
const step = { kind: "progress", name: "Open order", held: "total", independent: "shipping" };
const options = {
  books: ["shop", "stock"],
  files: [],
  storyBook: () => undefined,
  styles: { role: () => undefined, tokenPrefix: "--token-" },
};
const target = (config = step) => ({ [id]: { screen: [config] } });
const targets = { shop: target(), stock: target() };
const measured = { id, name: step.name, rule: "AS02", outcome: "pass" };
const current = (width, screenSteps, revision = "current") => ({
  kind: "shop",
  theme: "light",
  width,
  height: 800,
  revision,
  capturedAt: "2026-01-01T00:00:00Z",
  summary: { stories: 1, failed: 0, errors: 0, unknown: 0, rules: [] },
  issues: [],
  stages: { played: 1 },
  screenSteps,
});

void test("the declared steps survive an absent story, missing scan and a change in expectations", () => {
  const report = collectHealth({ ...options, screenTargets: targets });
  assert.ok(hasCollections(report));
  assert.deepEqual(
    screenResults(report).map((s) => [s.book, s.outcome]),
    [
      ["shop", "unknown"],
      ["stock", "unknown"],
    ],
  );
  assert.deepEqual(screenResults(collectHealth(options)), []);
  const changed = collectHealth({
    ...options,
    screenTargets: { ...targets, shop: target({ ...step, held: "profile" }) },
  });
  assert.notEqual(report.revision, changed.revision);
  assert.doesNotMatch(JSON.stringify(report), /shipping|profile/);
  assert.throws(
    () => collectHealth({ ...options, screenTargets: { typo: target() } }),
    /Unknown screen/,
  );
  assert.throws(
    () => collectHealth({ ...options, screenTargets: { shop: { " ": { screen: [step] } } } }),
    /Missing screen/,
  );
  assert.equal(
    hasCollections({ ...report, screenPlan: [...report.screenPlan, ...report.screenPlan] }),
    false,
  );
});

void test("a step is counted once per book, story and name across only the current scans", () => {
  const report = collectHealth({ ...options, revision: "current", screenTargets: targets });
  const earlier = current(320, [measured], "older");
  const check = (samples, expected) => {
    report.verification.samples = samples;
    assert.ok(hasCollections(report));
    assert.deepEqual(
      screenResults(report).map((s) => s.outcome),
      [expected, "unknown"],
    );
  };
  const phone = current(320, [measured]);
  const laptop = (outcome) => current(1280, [{ ...measured, outcome }]);
  check([earlier], "unknown");
  check([phone, laptop("pass"), earlier], "pass");
  check([phone, current(1280, [])], "unknown");
  check([phone, current(1280, [{ ...measured, rule: "another" }])], "unknown");
  for (const outcome of ["fail", "error", "unknown"]) check([phone, laptop(outcome)], outcome);
  check([phone, laptop("not_applicable")], "unknown");
  check([laptop("not_applicable")], "not_applicable");
  check([phone, laptop("pass")], "pass");
  delete report.screenPlan;
  assert.equal(screenResults(report).length, 1);
  report.verification.samples = [current(320, [measured, measured])];
  assert.equal(hasCollections(report), false);
});

void test("the downloadable snapshot keeps just the approved step fields", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "screen-results-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const load = (measures) => {
    writeFileSync(
      join(folder, "current-scorecard.json"),
      JSON.stringify({
        schemaVersion: 1,
        samples: [current(320, measures)],
      }),
    );
    return collectHealth({
      ...options,
      evidence: { folder },
      revision: "current",
      screenTargets: targets,
    });
  };
  const clean = load([{ ...measured, token: "private", witness: { draft: "private" } }]);
  assert.ok(hasCollections(clean));
  assert.deepEqual(clean.verification.samples[0].screenSteps, [measured]);
  assert.doesNotMatch(JSON.stringify(clean), /private/);
  const render = { commits: 0, controlCommits: 2, limit: 0 };
  const observation = { ...measured, rule: "commits", render };
  const profiled = load([
    { ...observation, render: { ...render, renderMs: 1.23, text: "private" } },
  ]);
  assert.deepEqual(profiled.verification.samples[0].screenSteps, [observation]);
  // A same-name step for a different rule cannot lend its numbers to the plan.
  assert.equal(screenResults(profiled)[0].results[0].render, undefined);
  assert.doesNotMatch(JSON.stringify(profiled), /private|renderMs/);
  for (const invalid of [
    [{ ...measured, render }],
    [{ ...observation, render: { ...render, commits: 1 } }],
    [{ ...observation, render: { ...render, controlCommits: 0 } }],
    [{ ...observation, render: { ...render, limit: 0.5 } }],
    [{ ...observation, outcome: "unknown" }],
    [{ ...measured, outcome: "ok" }],
    [{ ...measured, name: 17 }],
    [measured, measured],
    {},
  ]) {
    const broken = load(invalid);
    assert.equal(broken.verification.problems.length, 1);
    assert.ok(screenResults(broken).every((row) => row.outcome === "unknown"));
  }
});

void test("only a confirmed warning is advisory and render counts stay attached to the viewport", () => {
  const report = collectHealth({ ...options, revision: "current" });
  const row = {
    ...measured,
    rule: "commits",
    outcome: "fail",
    render: { commits: 1, limit: 0, controlCommits: 2 },
  };
  const issue = { id, check: row.name, rule: row.rule, status: "fail", severity: "warn" };
  const phone = { ...current(320, [row]), issues: [issue] };
  report.verification.samples = [
    phone,
    current(1280, [{ ...row, outcome: "pass", render: { ...row.render, commits: 0 } }]),
  ];
  const [step] = screenResults(report);
  assert.equal(step.outcome, "fail");
  assert.equal(step.advisory, true);
  assert.deepEqual(
    step.results.map((s) => [s.width, s.render.commits]),
    [
      [320, 1],
      [1280, 0],
    ],
  );
  for (const issues of [[], [{ ...issue, severity: "error" }]]) {
    report.verification.samples = [phone, { ...current(1280, [row]), issues }];
    assert.equal(screenResults(report)[0].advisory, false);
  }
});
