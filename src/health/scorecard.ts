import { readFileSync } from "node:fs";
import { isCount, isMember, isRecord, records } from "../json.ts";
import { commitCounts, validSteps, type MeasuredStep } from "./screens.ts";
import { readContexts } from "./accessibility.ts";

type View = { id: string; stage?: string; digest?: string; tree?: string };
export type Issue = {
  id: string;
  rule: string;
  status: string;
  method: string;
  severity: string;
  check?: string;
  contexts?: ReturnType<typeof readContexts>;
  experimental?: boolean;
  owner: string;
  summary: string;
  remedy?: string;
  reason?: string;
};
export type Sample<Book extends string = string> = {
  kind: Book;
  theme: string;
  width: number;
  height: number;
  browser?: string;
  revision?: string;
  capturedAt: string;
  stages: Record<string, number>;
  summary: ReturnType<typeof counts>;
  issues: Issue[];
  screenSteps?: MeasuredStep[];
  views?: View[];
};

function count(value: unknown) {
  if (!isCount(value)) throw new Error("Expected a nonnegative scorecard count.");
  return value;
}

function text(value: unknown) {
  if (typeof value !== "string") throw new Error("Expected a scorecard label.");
  return value;
}
function optional(value: unknown) {
  return value === undefined ? undefined : text(value);
}

// This is the downloadable report. Do not pass through raw rule objects,
// diagnostic payloads, page content, screenshots or arbitrary witness fields.
function counts(value: unknown) {
  if (!isRecord(value) || !records(value.rules) || !value.stories)
    throw new Error("Missing scorecard summary.");
  return {
    stories: count(value.stories),
    failed: count(value.failed),
    errors: count(value.errors),
    unknown: count(value.unknown),
    rules: value.rules.map((rule) => ({
      ruleId: text(rule.ruleId),
      ruleVersion: text(rule.ruleVersion),
      method: text(rule.method),
      targets: count(rule.targets),
      eligible: count(rule.eligible),
      checked: count(rule.checked),
      excluded: count(rule.excluded),
      passed: count(rule.passed),
      failed: count(rule.failed),
      unknown: count(rule.unknown),
      errors: count(rule.errors),
    })),
  };
}

function issue(value: Record<string, unknown>): Issue {
  return {
    id: text(value.id),
    rule: text(value.rule),
    status: text(value.status),
    method: text(value.method),
    severity: text(value.severity),
    check: optional(value.check),
    experimental: typeof value.experimental === "boolean" ? value.experimental : undefined,
    contexts: value.rule === "axe" ? readContexts(value.witness) : undefined,
    owner: text(value.owner),
    summary: text(value.summary),
    remedy: optional(value.remedy),
    reason: optional(value.reason),
  };
}

export function readSamples<Book extends string>(
  file: string,
  books: readonly Book[],
): Sample<Book>[] {
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !records(value.samples) ||
    !value.samples.length
  )
    throw new Error("Missing samples.");
  return value.samples.map((sample) => {
    const { kind, width, height, capturedAt, views, issues, stages, screenSteps } = sample;
    if (
      !isMember(books, kind) ||
      typeof capturedAt !== "string" ||
      !Number.isFinite(Date.parse(capturedAt)) ||
      !isRecord(stages) ||
      !records(issues) ||
      (screenSteps !== undefined && !validSteps(screenSteps)) ||
      (views !== undefined && !records(views))
    )
      throw new Error("Invalid scorecard sample.");
    return {
      kind,
      theme: text(sample.theme),
      width: count(width),
      height: count(height),
      browser: optional(sample.browser),
      revision: optional(sample.revision),
      capturedAt,
      stages: Object.fromEntries(Object.entries(stages).map(([name, n]) => [name, count(n)])),
      summary: counts(sample.summary),
      issues: issues.map(issue),
      ...(screenSteps && {
        screenSteps: screenSteps.map(({ id, rule, name, outcome, render }) => ({
          id,
          name,
          rule,
          outcome,
          ...(render && { render: commitCounts(render) }),
        })),
      }),
      views: views?.map((view) => ({
        id: text(view.id),
        stage: optional(view.stage),
        digest: optional(view.digest),
        tree: optional(view.tree),
      })),
    };
  });
}
export interface ViewportMatch {
  stories: string[];
  accessibility: "same" | "different" | "unavailable";
}

export function sameViewport(samples: readonly Sample[]) {
  const groups: ViewportMatch[] = [];
  let compared = 0;
  const valid = (v?: string) => !!v && /^[0-9a-f]{64}$/.test(v);
  for (const [kind, runs] of Map.groupBy(samples, (s) => s.kind)) {
    // Each member of a group must match in every measured scenario in
    // one build. Different browser versions are different experiments.
    if (new Set(runs.map((r) => r.width)).size < 2) continue;
    const [first] = runs;
    if (
      !first?.revision ||
      !first.browser ||
      runs.some((r) => r.revision !== first.revision || r.browser !== first.browser)
    )
      continue;
    const byId = runs.map(
      (run) =>
        new Map(
          run.views
            ?.filter((v) => v.stage === "rendered" || v.stage === "played")
            .map((v) => [v.id, v]),
        ),
    );
    const signatures = new Map<string, { id: string; tree?: string }[]>();
    const [reference] = byId;
    if (!reference) continue;
    for (const id of reference.keys()) {
      const views = byId.map((m) => m.get(id));
      const pixels = views.map((v) => v?.digest);
      if (!pixels.every(valid)) continue;
      const trees = views.map((v) => v?.tree);
      const signature = pixels.join("|");
      const group = signatures.get(signature) ?? [];
      group.push({ id: kind + "/" + id, tree: trees.every(valid) ? trees.join("|") : undefined });
      signatures.set(signature, group);
      compared++;
    }
    for (const group of signatures.values()) {
      if (group.length < 2) continue;
      const trees = new Set(group.map((r) => r.tree));
      groups.push({
        stories: group.map((r) => r.id),
        accessibility: trees.has(undefined) ? "unavailable" : trees.size > 1 ? "different" : "same",
      });
    }
  }
  return { compared, groups: groups.sort((a, b) => b.stories.length - a.stories.length) };
}
