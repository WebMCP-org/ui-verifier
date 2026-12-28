import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectHealth } from "../src/health/report.ts";
import { hasCollections } from "../src/dashboard/snapshot.ts";
import { viewportSignals } from "../src/health/signals.ts";

const revision = "new";
const book = "forms",
  storyId = "input--ready";
const plan = {
  checks: [{ id: "set", coverage: 1 }],
  controls: [
    { id: "ok", witness: "private-initial", failures: [] },
    { id: "bad", witness: "private-edit", failures: [{ id: "set", code: "missing" }] },
  ],
};
const scenario = { book, storyId, plan };
const calibration = {
  schemaVersion: 1,
  outcome: "pass",
  revisions: { forms: revision },
  engines: ["chromium"],
  pairs: false,
  versions: { chromium: "1" },
  results: [
    {
      ...scenario,
      name: "input",
      engine: "chromium",
      evidence: plan.controls.map(({ id, witness, failures }) => ({
        id,
        witness,
        checks: [
          {
            id: "set",
            coverage: 1,
            ...(failures.length ? { outcome: "fail", code: "missing" } : { outcome: "pass" }),
          },
        ],
      })),
    },
  ],
};
const viewports = [{ width: 320, height: 740 }];
const comparison = {
  schemaVersion: 1,
  book,
  revision,
  engine: "chromium",
  theme: "light",
  version: "1",
  viewports,
  retries: [],
  comparison: { unresolved: 4 },
  input: {
    signals: viewportSignals(viewports),
    observations: [storyId, "input--error"].map((id, i) => ({
      id,
      samples: [0, 1].map(() => [String(i).repeat(64), "b".repeat(64), "c".repeat(64)]),
    })),
  },
};
function reports(t) {
  const folder = mkdtempSync(join(tmpdir(), "health-study-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const read = () =>
    collectHealth({
      books: [book],
      revision,
      storyBook: () => book,
      files: [
        {
          owner: "ui",
          path: "Input.stories.ts",
          text: 'export default { title: "Input" }; export const Ready = {}; export const Error = {};',
        },
      ],
      styles: { tokenPrefix: "--test-", role: () => undefined },
      evidence: {
        folder,
        calibration: { scenarios: { input: scenario } },
        comparison: { book, viewports },
      },
    });
  const save = (file, data, change = () => {}) => {
    const copy = structuredClone(data);
    change(copy);
    writeFileSync(join(folder, file + ".json"), JSON.stringify(copy));
    return read();
  };
  return {
    read,
    controls: (change) => save("calibration", calibration, change),
    stories: (change) => save("comparison", comparison, change),
  };
}

void test("health regrades the current plan, reports missing controls and keeps witnesses private", (t) => {
  const { read, controls } = reports(t);
  assert.equal(read().calibration.status, "Unmeasured");
  const ok = controls();
  assert.equal(ok.calibration.status, "Complete");
  assert.ok(hasCollections(ok));
  assert.ok(!JSON.stringify(ok).includes("private-"));
  const stale = controls((data) => (data.revisions.forms = "old"));
  assert.equal(stale.calibration.status, "Older build");
  assert.deepEqual(stale.calibration.controls[0].results, []);
  for (const change of [
    (d) => d.engines.push("webkit"),
    (d) => d.results.push(d.results[0]),
    (d) => (d.results[0].book = "another"),
    (d) => d.results[0].plan.controls.pop(),
    (d) => d.results[0].evidence.pop(),
    (d) => (d.results[0].evidence[0].witness = "wrong"),
    (d) => (d.outcome = "unknown"),
    (d) => (d.pairs = true),
    (d) => (d.results[0].evidence[0].error = "interrupted"),
  ]) {
    const report = controls(change);
    assert.equal(report.calibration.status, "Incomplete");
    assert.ok(report.verification.problems.length);
  }
  const failed = controls(
    (d) => (d.results[0].evidence[1].checks = d.results[0].evidence[0].checks),
  );
  assert.equal(failed.calibration.status, "Failed");
  assert.equal(failed.calibration.controls[1].results[0].verdict, "missed");
  ok.calibration.controls[0].results[0].verdict = "invented";
  assert.equal(hasCollections(ok), false);
});

void test("health rebuilds differences from digests and requires the exact build, environment and story selection", (t) => {
  const { read, stories } = reports(t);
  assert.equal(read().comparison.status, "Unmeasured");
  const ok = stories();
  assert.equal(ok.comparison.status, "Complete");
  assert.equal(ok.comparison.summary.unresolved, 0);
  assert.ok(!JSON.stringify(ok).includes("c".repeat(64)));
  assert.ok(hasCollections(ok));
  assert.equal(stories((d) => (d.revision = "old")).comparison.status, "Older build");
  for (const change of [
    (d) => (d.book = "wrong"),
    (d) => (d.theme = "dark"),
    (d) => (d.engine = "webkit"),
    (d) => d.viewports[0].height++,
    (d) => d.input.observations.pop(),
    (d) => d.input.signals.reverse(),
    (d) => d.input.observations[1].samples.pop(),
    (d) => (d.input.observations[0].samples[0][1] = "unavailable"),
    (d) => (d.input.observations[0].id = "wrong"),
  ])
    assert.equal(stories(change).comparison.status, "Incomplete");
  ok.comparison.summary.groups[0].indices = [-1];
  assert.equal(hasCollections(ok), false);
});
