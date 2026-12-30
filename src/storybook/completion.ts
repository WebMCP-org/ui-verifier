import { isRecord, records } from "../json.ts";
import type { Finding } from "../policy/report.ts";

export interface Completion {
  storyId: string;
  status: string;
  reporters?: {
    type: string;
    status: string;
    version?: number;
    result?: unknown;
  }[];
}

/** Expose the minimum completion state to probes that don't run verification.
 * Never forward arbitrary reporter names or a runner's failure message. */
export function completionStatus(findings: readonly Finding[]) {
  const completed = findings.some((item) => item.ruleId === "story" && item.outcome === "pass");
  const reporters = findings.find((item) => item.ruleId === "story" && item.outcome === "fail")
    ?.witness?.reporters;
  if (!Array.isArray(reporters)) return { completed };
  return {
    completed: false,
    failedReporter: reporters.includes("a11y") ? ("a11y" as const) : ("other" as const),
  };
}

/** Story errors often contain user text, HTML and absolute paths. Keep the
 * exception class and generated story location only, never the raw stack. */
export function interactionFailure(error: { name?: unknown; stack?: unknown }) {
  const kind =
    typeof error?.name === "string" &&
    [
      "AssertionError",
      "TypeError",
      "RangeError",
      "ReferenceError",
      "TimeoutError",
      "TestingLibraryElementError",
    ].includes(error.name)
      ? error.name
      : "Error";
  const site =
    typeof error?.stack === "string" &&
    error.stack.match(
      /^\s*at [^\n]*\/([\w.-]{1,140}\.stories(?:-[\w-]+)?\.[jt]sx?)(?:\?[^\s:]*)?:(\d{1,9}):(\d{1,9})\)?$/mu,
    );
  if (!site || !site[1]) return { kind };
  return { kind, file: site[1], line: Number(site[2]), column: Number(site[3]) };
}

/** Storybook reports an error both for a thrown play function and for a
 * reporter that found a problem in a successfully rendered story. Preserve
 * both when they coincide. Only include identifiers from the reporter. */
export function completionEvidence(
  { storyId, status, reporters = [] }: Completion,
  crashed: boolean,
  {
    played,
    initial,
    failure,
  }: { played?: boolean; initial?: boolean; failure?: ReturnType<typeof interactionFailure> } = {},
) {
  const failed = reporters.filter((r) => r.status === "failed");
  const findings: Finding[] = [];
  const base = {
    ruleId: "story",
    method: "browser",
    scope: "Storybook completion",
    subject: storyId,
  } as const;
  if (crashed || (status === "error" && !failed.length))
    findings.push({
      ...base,
      outcome: "error",
      summary: "Storybook could not complete the render or play function.",
      reason: failure
        ? failure.kind +
          (failure.file
            ? " in " + failure.file + " at " + failure.line + ":" + failure.column
            : "") +
          ". Inspect the interaction log in Storybook."
        : "Inspect the interaction log and unhandled exceptions for this story.",
      ...(failure && { witness: failure }),
      ...(failure?.file && { source: { line: failure.line, column: failure.column } }),
    });
  if (failed.length) {
    const rules = [
      ...new Set(
        failed.flatMap((r) =>
          r.type === "a11y" && isRecord(r.result) && records(r.result.violations)
            ? r.result.violations.flatMap((v) => (typeof v.id === "string" ? [v.id] : []))
            : [],
        ),
      ),
    ].sort();
    const sources = failed.map((r) => r.type).sort();
    findings.push({
      ...base,
      outcome: "fail",
      summary: "A Storybook reporter failed.",
      observed: [...sources, ...rules].join(", "),
      witness: { reporters: sources, rules },
      reason:
        "Inspect the affected reporter. The same rule may also appear in the independent browser results.",
    });
  }
  if (!findings.length) {
    if (status !== "success") {
      findings.push({
        ...base,
        outcome: "unknown",
        summary: "Story completion was not confirmed.",
        reason: "Replay the story and inspect the Storybook status.",
      });
    } else {
      findings.push({
        ...base,
        outcome: "pass",
        scope: played ? "render and play" : initial ? "initial render" : "render",
        summary: played
          ? "The story and its play function completed."
          : "The story rendered. No play function ran.",
      });
    }
  }
  return findings;
}
