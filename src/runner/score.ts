import { strict as assert } from "node:assert";
import { commitCounts } from "../health/screens.ts";
import { storyIds, type Entries } from "../storybook/story-index.ts";
import { ruleDefinition } from "../policy/report.ts";
import { summarizeStories } from "./summary.ts";
import type { scanStories } from "./stories.ts";

export interface Scenario {
  kind: string;
  theme: string;
  width: number;
  height: number;
  name?: string;
  command?: string;
  revision?: string;
  capturedAt: string;
}

/** Project a complete single-viewport sample into a scorecard. Keep raw
 * witnesses local and use readEvidence to generate the shareable subset. */
export function scoreSample(
  scan: Awaited<ReturnType<typeof scanStories>>,
  index: Entries,
  scenario: Scenario,
) {
  const { kind, theme, width, height, name, command, revision, capturedAt } = scenario;
  const { schemaVersion, reports, coverage, elements } = scan;
  const ids = storyIds(index);
  assert.equal(schemaVersion, 1);
  assert.deepEqual(
    reports.map((r) => r.storyId).sort(),
    ids,
    "Sample must cover every story ID in " + kind,
  );
  const summary = summarizeStories(reports, elements);
  const issues = [];
  const screenSteps = [];
  const stages: Record<string, number> = {};
  const themeOverrides = [];
  const policies = new Set<string>();
  const durations = [];
  let blockedRequests = 0;
  for (const run of [...(coverage ? [coverage] : []), ...reports]) {
    const env = run.environment;
    if (env.stage) {
      assert.equal(env.width, width, run.storyId);
      assert.equal(env.height, height, run.storyId);
      if (env.theme !== theme) themeOverrides.push({ storyId: run.storyId, observed: env.theme });
      if (typeof env.elapsedMs === "number" && Number.isFinite(env.elapsedMs))
        durations.push(env.elapsedMs);
      stages[env.stage] = (stages[env.stage] ?? 0) + 1;
    }
    blockedRequests += Number(env.blockedRequests ?? 0);
    policies.add(run.policyRevision);
    for (const f of run.findings) {
      if (f.screenStep) {
        const render =
          f.ruleId === "commits" && (f.outcome === "pass" || f.outcome === "fail")
            ? commitCounts(f.coverage)
            : undefined;
        screenSteps.push({
          id: run.storyId,
          name: f.subject,
          rule: f.ruleId,
          outcome: f.outcome,
          ...(render && { render }),
        });
      }
      if (f.outcome === "pass" || f.outcome === "not_applicable") continue;
      const definition = ruleDefinition(run.policy, f.ruleId);
      issues.push({
        id: run.storyId,
        title: index[run.storyId]?.title,
        name: index[run.storyId]?.name,
        rule: f.ruleId,
        status: f.outcome,
        method: f.method,
        scope: f.scope,
        severity: f.severity,
        check: f.screenStep ? f.subject : f.witness?.rule,
        experimental: f.witness?.experimental,
        owner: definition.owner,
        summary: f.summary,
        remedy: definition.remedy,
        reason: f.reason,
        target: f.subject,
        observed: f.observed,
        expected: f.expected,
        steps: f.steps,
        source: f.source,
        witness: f.witness,
        exception: f.exception,
      });
    }
  }
  const first = reports.find((r) => r.environment.stage);
  if (
    reports.some((r) => r.environment.stage && r.environment.browser !== first?.environment.browser)
  )
    throw new Error("Sample includes multiple browsers.");
  durations.sort((a, b) => a - b);
  const sample = {
    kind,
    theme,
    width,
    height,
    name,
    browser: first?.environment.browser,
    preset: first?.policy.layers,
    policies: [...policies],
    stages,
    capturedAt,
    views: reports.map(({ storyId: id, environment: env }) => ({
      id,
      stage: env.stage,
      digest: env.viewportDigest,
      tree: env.treeDigest,
    })),
    revision,
    themeOverrides,
    blockedRequests,
    medianMs: durations.length ? durations[Math.floor(durations.length / 2)] : null,
    command,
    index: coverage?.findings,
    summary,
    ...(screenSteps.length && { screenSteps }),
    issues,
  };
  return sample;
}
