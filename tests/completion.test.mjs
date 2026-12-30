import assert from "node:assert/strict";
import { test } from "node:test";
import {
  completionEvidence,
  completionStatus,
  interactionFailure,
} from "../src/storybook/completion.ts";
import { checkCoverage } from "../src/runner/stories.ts";
import { resolvePolicy } from "../src/policy/resolve.ts";
import { recommended } from "../src/policy/recommended.ts";
import { report } from "../src/policy/report.ts";

void test("a failed reporter preserves the play result and never copies story content", () => {
  const storyId = "menu--open";
  const event = {
    storyId,
    status: "error",
    reporters: [
      {
        type: "a11y",
        status: "failed",
        result: { violations: [{ id: "aria-hidden-focus", nodes: [{ html: "private" }] }] },
      },
      { type: "test", status: "passed" },
    ],
  };
  const result = completionEvidence(event, false);
  assert.deepEqual(
    result.map((r) => r.outcome),
    ["fail"],
  );
  assert.equal(result[0].observed, "a11y, aria-hidden-focus");
  assert.deepEqual(completionStatus(result), { completed: false, failedReporter: "a11y" });
  assert.deepEqual(
    completionStatus(
      completionEvidence({ ...event, reporters: [{ type: "private", status: "failed" }] }, false),
    ),
    { completed: false, failedReporter: "other" },
  );
  assert.deepEqual(completionStatus(completionEvidence({ storyId, status: "success" }, false)), {
    completed: true,
  });
  assert.deepEqual(completionStatus(completionEvidence({ storyId, status: "pending" }, false)), {
    completed: false,
  });
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.deepEqual(
    completionEvidence(event, true).map((r) => r.outcome),
    ["error", "fail"],
  );
  assert.equal(completionEvidence({ storyId, status: "error" }, false)[0].outcome, "error");
  assert.equal(completionEvidence({ storyId, status: "success" }, true)[0].outcome, "error");
});

void test("wildcard browser requirements apply to each story and leave the index check independent", () => {
  const policy = resolvePolicy({
    name: "project",
    version: "1",
    extends: [recommended],
    rules: { ST08: { targets: ["*"] } },
  });
  const stories = ["action--default"];
  const build = { schemaVersion: 1, stories, policy: { policy, revision: "test" } };
  assert.equal(checkCoverage(build, stories).exitCode, 0);
  assert.equal(checkCoverage(build, []).exitCode, 1);
  assert.equal(
    report({ runId: "a", inputRevision: "b", storyId: stories[0] }, policy, "test", [], {})
      .exitCode,
    2,
  );
});

void test("completion distinguishes a render from an interaction and keeps only the failure site", () => {
  const event = { storyId: "mail--draft", status: "success" };
  const details = interactionFailure({
    name: "AssertionError",
    message: "private invoice",
    stack:
      "Error: private invoice\n  at play (http://localhost:6006/assets/Mail.stories-2AF_bc.js:16:302)",
  });
  const [f] = completionEvidence(event, true, { played: true, failure: details });
  assert.equal(f.outcome, "error");
  assert.equal(f.witness.file, "Mail.stories-2AF_bc.js");
  assert.deepEqual(f.source, { line: 16, column: 302 });
  assert.doesNotMatch(JSON.stringify(f), /localhost|private|invoice/);
  assert.match(f.reason, /AssertionError/);
  assert.equal(completionEvidence(event, false, { played: true })[0].scope, "render and play");
  assert.equal(completionEvidence(event, false)[0].scope, "render");
  assert.equal(completionEvidence(event, false, { initial: true })[0].scope, "initial render");
  assert.equal(completionEvidence({ ...event, status: "skipped" }, false)[0].outcome, "unknown");
  assert.deepEqual(
    interactionFailure({ name: "private", stack: "at /Users/private/app.jsx:22:13" }),
    { kind: "Error" },
  );
});
