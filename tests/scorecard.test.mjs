import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeStories } from "../src/runner/summary.ts";
import { recommended } from "../src/policy/recommended.ts";
import { report } from "../src/policy/report.ts";
import { resolvePolicy } from "../src/policy/resolve.ts";

const policy = resolvePolicy(recommended);
function observed(id, ...outcomes) {
  return report(
    { storyId: id, inputRevision: "abc", runId: "xyz" },
    policy,
    "preset-1",
    outcomes.map((outcome) => ({
      ruleId: "axe",
      outcome,
      subject: id,
      method: "browser",
      scope: "document",
      summary: "Sentinel",
    })),
    { stage: "played" },
  );
}

void test("count an affected story once and retain simultaneous findings and uncertainty", () => {
  const totals = summarizeStories([
    observed("account", "fail", "fail", "unknown"),
    observed("chat", "pass", "pass"),
    observed("splash", "not_applicable"),
    observed("files", "unknown"),
    observed("sidebar", "pass", "unknown"),
    observed("run", "error"),
  ]);
  assert.deepEqual(totals.rules, [
    {
      ruleId: "axe",
      ruleVersion: "1.0.0",
      method: "browser",
      targets: 6,
      eligible: 5,
      checked: 3,
      passed: 1,
      failed: 1,
      unknown: 3,
      errors: 1,
      excluded: 1,
    },
  ]);
  assert.equal(totals.exitCode, 3);
  assert.equal(totals.stories, 6);
  assert.equal(totals.failed, 1);
  assert.equal(totals.blocked, 1);
  assert.equal(totals.records, 10);
});
void test("empty samples and duplicate story runs cannot inflate coverage", () => {
  assert.throws(() => summarizeStories([]), /No stories/);
  assert.throws(
    () => summarizeStories([observed("draft", "pass"), observed("draft", "fail")]),
    /Duplicate/,
  );
  const advisory = observed("draft", "fail");
  assert.equal(summarizeStories([advisory]).failed, 1);
  assert.equal(summarizeStories([advisory]).blocked, 0);
});

void test("count distinct manifest hosts, preserving failures and missing observations", () => {
  const reports = ["pass", "pass", "fail", "unknown"].map((status, i) => {
    const run = observed("page-" + i, status);
    run.findings[0].ruleId = "registration";
    run.findings[0].subject = i === 3 ? "my-aside" : "my-panel";
    return run;
  });
  assert.deepEqual(
    summarizeStories(reports, { "my-panel": [], "my-aside": [], "my-tile": [] }).elements,
    { declared: 3, observed: 1, unobserved: ["my-aside", "my-tile"], failed: ["my-panel"] },
  );
});

void test("slot sightings can be complementary without converting either partial observation to a pass", () => {
  const reports = ["label", "error"].map((name) => {
    const run = observed(name, "unknown");
    Object.assign(run.findings[0], {
      ruleId: "SH01",
      subject: "my-input",
      witness: { seen: [name] },
    });
    return run;
  });
  const totals = summarizeStories(reports, { "my-input": ["label", "error", "help"] });
  assert.deepEqual(totals.slots, { declared: 3, observed: 2, unobserved: ["my-input/help"] });
  assert.equal(totals.unknown, 2);
  assert.equal(totals.rules[0].passed, 0);
});
