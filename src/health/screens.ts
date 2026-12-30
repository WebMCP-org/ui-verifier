import { isCount, isMember, isRecord, records } from "../json.ts";
import { outcomes } from "../policy/shape.ts";
import type { Outcome } from "../policy/report.ts";
import type { HealthReport } from "./report.ts";

type Step = { id: string; name: string; rule: string };
export type PlannedStep = Step & { book: string };
type CommitCounts = { commits: number; limit: number; controlCommits: number };
export type MeasuredStep = Step & { outcome: Outcome; render?: CommitCounts };

/** Keep the counts needed to interpret the budget. Do not share raw samples. */
export function commitCounts(value: unknown): CommitCounts | undefined {
  if (!isRecord(value)) return;
  const { commits, limit, controlCommits } = value;
  if (isCount(commits) && isCount(limit) && isCount(controlCommits) && controlCommits > 0)
    return { commits, limit, controlCommits };
}

function label(value: unknown) {
  return typeof value === "string" && !!value.trim();
}

function distinct(value: unknown, planned: boolean) {
  if (!records(value)) return false;
  const keys = new Set<string>();
  for (const { book, id, name, rule, outcome, render } of value) {
    if (![id, name, rule].every(label) || (planned ? !label(book) : !isMember(outcomes, outcome)))
      return false;
    if (render !== undefined) {
      const counts = commitCounts(render);
      if (
        planned ||
        rule !== "commits" ||
        !counts ||
        (outcome !== "pass" && outcome !== "fail") ||
        (outcome === "pass" && counts.commits > counts.limit)
      )
        return false;
    }
    const key = JSON.stringify([planned ? book : null, id, name]);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

export const validSteps = (value: unknown): value is MeasuredStep[] => distinct(value, false);
export const validPlan = (value: unknown): value is PlannedStep[] => distinct(value, true);

function status(results: Outcome[]): Outcome {
  if (results.includes("error")) return "error";
  if (results.includes("fail")) return "fail";
  if (!results.length || results.includes("unknown")) return "unknown";
  if (results.every((s) => s === "not_applicable")) return "not_applicable";
  return results.every((s) => s === "pass") ? "pass" : "unknown";
}

const keyOf = (book: string, { id, name }: Step) => JSON.stringify([book, id, name]);

/** One result per named step in one story. A passing phone run cannot
 * fill in a missing desktop result. Never reuse an older build's pass. */
export function screenResults({ verification, screenPlan, revision }: HealthReport) {
  const steps = new Map<string, PlannedStep>();
  for (const step of screenPlan ?? []) steps.set(keyOf(step.book, step), step);
  const current = verification.samples.filter((sample) => sample.revision === revision);
  if (!steps.size && !current.some((s) => s.screenSteps?.length)) return [];
  const scans = current.map((sample) => {
    const results = new Map<string, MeasuredStep>();
    for (const step of sample.screenSteps ?? []) {
      const key = keyOf(sample.kind, step);
      if (!steps.has(key))
        steps.set(key, { book: sample.kind, id: step.id, name: step.name, rule: step.rule });
      results.set(key, step);
    }
    const issues = new Map(
      sample.issues.map((i) => [JSON.stringify([i.id, i.rule, i.check, i.status]), i]),
    );
    return { sample, results, issues };
  });
  return [...steps].map(([key, step]) => {
    const results = scans
      .filter(({ sample }) => sample.kind === step.book)
      .map(({ sample, results, issues }) => {
        const found = results.get(key);
        const outcome = found?.rule === step.rule ? found.outcome : "unknown";
        const issue = issues.get(JSON.stringify([step.id, step.rule, step.name, outcome]));
        return {
          width: sample.width,
          height: sample.height,
          theme: sample.theme,
          browser: sample.browser,
          outcome,
          render: found?.rule === step.rule ? found.render : undefined,
          issue,
        };
      });
    const outcome = status(results.map((r) => r.outcome));
    const advisory =
      outcome === "fail" &&
      results.every((r) => r.outcome !== "fail" || r.issue?.severity === "warn");
    return { ...step, key, results, outcome, advisory };
  });
}
