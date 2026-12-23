import type { Outcome } from "./report.ts";

export interface RepairEvidence {
  protectedRevision: string;
  checks: readonly { id: string; outcome: Outcome; coverage: number }[];
  caught: readonly string[];
}

type Decision = "retry" | "accepted" | "exhausted" | "stalled";

/** Compare observations from a trusted evaluator. The host owns which files
 * may change, how protected inputs are fingerprinted and how checks are run.
 * This function never executes candidate code or changes a file. */
export function createRepairReview(
  baseline: RepairEvidence,
  controls: readonly string[],
  stopped: () => boolean,
) {
  const required = structuredClone(baseline);
  const mutations = new Set(controls);
  let attempts = 0,
    stalled = 0,
    closed: string | undefined;
  function stop(reason: string): never {
    closed = reason;
    throw new Error(reason);
  }
  function guard() {
    if (closed) throw new Error("The review is closed. " + closed);
    if (stopped()) stop("Operator stop requested.");
  }
  if (!mutations.size || mutations.size !== controls.length || mutations.has(""))
    stop("Specify distinct negative controls.");
  const keys = new Map(required.checks.map((item) => [item.id, item.coverage]));
  function evaluate(input: RepairEvidence) {
    guard();
    if (!required.protectedRevision || input.protectedRevision !== required.protectedRevision)
      stop("Protected evidence or policy changed.");
    if ([...mutations].some((name) => !input.caught.includes(name)))
      stop("A negative control escaped.");
    if (
      !keys.size ||
      keys.size !== input.checks.length ||
      new Set(input.checks.map((row) => row.id)).size !== keys.size
    )
      stop("Target coverage changed.");
    for (const item of input.checks) {
      if (!["pass", "fail"].includes(item.outcome))
        stop("Inconclusive observation. Review required.");
      const requiredCoverage = keys.get(item.id);
      if (
        !item.id ||
        requiredCoverage === undefined ||
        !Number.isFinite(item.coverage) ||
        item.coverage <= 0 ||
        item.coverage < requiredCoverage
      )
        stop("Evidence coverage lost.");
    }
    return new Set(input.checks.filter((item) => item.outcome === "fail").map((item) => item.id));
  }
  let remaining = evaluate(required);
  if (!remaining.size) stop("Expected the baseline defect to reproduce.");
  return {
    guard,
    record(trial: RepairEvidence): Decision {
      const failures = evaluate(trial);
      if ([...failures].some((id) => !remaining.has(id)))
        stop("A previously passing observation regressed.");
      attempts++;
      stalled = failures.size < remaining.size ? 0 : stalled + 1;
      remaining = failures;
      const result: Decision = !failures.size
        ? "accepted"
        : attempts >= 3
          ? "exhausted"
          : stalled >= 2
            ? "stalled"
            : "retry";
      if (result !== "retry") closed = result;
      return result;
    },
  };
}
