import { isCount, isRecord, records } from "../json.ts";
import { calibrate, type CalibrationPlan, type ControlObservation } from "./calibration.ts";
import { sameRun, type Identity, type Outcome } from "./report.ts";

export interface RepairEvidence extends Identity {
  protectedRevision: string;
  checks: readonly { id: string; outcome: Outcome; coverage: number }[];
  calibration: Identity & { observations: readonly ControlObservation[] };
}

type Decision = "retry" | "accepted" | "exhausted" | "stalled";

/** Compare observations from a trusted evaluator. The host owns which files
 * may change, how protected inputs are fingerprinted and how checks are run.
 * This function never executes candidate code or changes a file. */
export function createRepairReview(
  baseline: RepairEvidence,
  controls: CalibrationPlan,
  stopped: () => boolean,
) {
  const required = structuredClone(baseline);
  const plan = structuredClone(controls);
  const runs = new Set<string>();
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
  if (!records(required.checks)) stop("Missing baseline observations.");
  const keys = new Map(required.checks.map((item) => [item.id, item.coverage]));
  function evaluate(input: RepairEvidence) {
    guard();
    if (
      !isRecord(input) ||
      typeof required.protectedRevision !== "string" ||
      !required.protectedRevision.trim() ||
      input.protectedRevision !== required.protectedRevision
    )
      stop("Protected evidence or policy changed.");
    if (
      input.storyId !== required.storyId ||
      [input.storyId, input.runId, input.inputRevision].some(
        (id) => typeof id !== "string" || !id.trim(),
      ) ||
      !sameRun(input, input.calibration) ||
      runs.has(input.runId)
    )
      stop("Missing, stale or mismatched control evidence.");
    runs.add(input.runId);
    const report = calibrate(plan, input.calibration.observations);
    if (report.outcome !== "pass") {
      const issue = report.controls.find(
        ({ verdict }) => verdict !== "allowed" && verdict !== "caught",
      );
      stop(
        issue
          ? "Control " + issue.id + " was " + issue.verdict + "."
          : "Unexpected control evidence.",
      );
    }
    if (
      !records(input.checks) ||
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
        typeof item.id !== "string" ||
        !item.id.trim() ||
        requiredCoverage === undefined ||
        !isCount(item.coverage) ||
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
