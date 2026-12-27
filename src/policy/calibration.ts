import { isCount, isRecord, records } from "../json.ts";
import type { Outcome } from "./report.ts";

/** Stable codes describe causes. Never infer them from a thrown error or display text. */
export interface Failure {
  id: string;
  code: string;
}

export interface Control {
  id: string;
  /** Read this independently of the checks, e.g. the actual target of an injected link. */
  witness: string;
  /** An empty set denotes a valid variation. Other checks must still pass. */
  failures: readonly Failure[];
}

export interface CalibrationPlan {
  checks: readonly { id: string; coverage: number }[];
  controls: readonly Control[];
}

export interface ControlObservation {
  id: string;
  witness?: string;
  checks: readonly { id: string; coverage: number; outcome: Outcome; code?: string }[];
  error?: string;
}

export type Verdict =
  | "allowed"
  | "caught"
  | "missed"
  | "false-alarm"
  | "wrong-reason"
  | "inconclusive";

export interface ControlResult {
  id: string;
  verdict: Verdict;
  expected: readonly Failure[];
  observed: readonly Failure[];
  reason?: string;
}

const named = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.trim() === value;

function unique(rows: unknown, key: string) {
  return (
    records(rows) &&
    rows.every((row) => named(row[key])) &&
    new Set(rows.map((row) => row[key])).size === rows.length
  );
}

/** A positive control catches an always-red verifier. A negative one catches an always-green verifier. */
export function validateCalibrationPlan(plan: CalibrationPlan): void {
  if (
    !isRecord(plan) ||
    !unique(plan.checks, "id") ||
    !plan.checks.length ||
    plan.checks.some(({ coverage }) => !isCount(coverage) || coverage === 0)
  )
    throw new Error("Specify distinct checks with positive coverage.");
  const checks = new Set(plan.checks.map(({ id }) => id));
  if (!unique(plan.controls, "id") || !unique(plan.controls, "witness"))
    throw new Error("Specify distinct controls with independent witnesses.");
  for (const control of plan.controls) {
    if (
      !unique(control.failures, "id") ||
      control.failures.some(({ id, code }) => !checks.has(id) || !named(code))
    )
      throw new Error("Expected distinct, planned failure codes for control " + control.id);
  }
  if (
    !plan.controls.some((item) => !item.failures.length) ||
    !plan.controls.some((item) => item.failures.length)
  )
    throw new Error("Specify both valid and deliberately broken controls.");
  const challenged = new Set(
    plan.controls.flatMap((control) => control.failures.map((failure) => failure.id)),
  );
  for (const id of checks) {
    if (!challenged.has(id)) throw new Error("Missing a negative control for check " + id);
  }
}

function compare(
  { id, witness, failures: expected }: Control,
  required: ReadonlyMap<string, number>,
  row: ControlObservation | undefined,
): ControlResult {
  const observed: Failure[] = [];
  const incomplete = (reason: string): ControlResult => ({
    id,
    verdict: "inconclusive",
    expected,
    observed,
    reason,
  });
  if (!row) return incomplete("No unique observation for this control.");
  if (row.error !== undefined) return incomplete("The runner reported an error.");
  if (row.witness !== witness) return incomplete("The control did not reach its intended state.");
  if (!unique(row.checks, "id") || row.checks.length !== required.size)
    return incomplete("Check inventory changed.");

  for (const check of row.checks) {
    const minimum = required.get(check.id);
    if (minimum === undefined || !isCount(check.coverage) || check.coverage < minimum)
      return incomplete("Check coverage changed for " + check.id);
    if (check.outcome === "fail" && named(check.code))
      observed.push({ id: check.id, code: check.code });
    else if (check.outcome !== "pass" || check.code !== undefined)
      return incomplete("No conclusive result for " + check.id);
  }

  let verdict: Verdict;
  if (!expected.length) verdict = observed.length ? "false-alarm" : "allowed";
  else if (!observed.length) verdict = "missed";
  else if (
    expected.length === observed.length &&
    expected.every((failure) =>
      observed.some((other) => other.id === failure.id && other.code === failure.code),
    )
  )
    verdict = "caught";
  else verdict = "wrong-reason";
  return { id, verdict, expected, observed };
}

/** Compare one fixed set of checks in one environment. The trusted host runs
 * the controls, observes activation, and keeps the plan away from the candidate. */
export function calibrate(plan: CalibrationPlan, observations: readonly ControlObservation[]) {
  validateCalibrationPlan(plan);
  const required = new Map(plan.checks.map(({ id, coverage }) => [id, coverage]));
  const rows = new Map<string, ControlObservation | undefined>();
  const valid = records(observations);
  if (valid) {
    for (const row of observations) rows.set(row.id, rows.has(row.id) ? undefined : row);
  }
  const controls = plan.controls.map((item) => compare(item, required, rows.get(item.id)));
  const complete =
    valid &&
    observations.length === controls.length &&
    controls.every((item) => item.verdict !== "inconclusive");
  const outcome = !complete
    ? "unknown"
    : controls.every((item) => item.verdict === "caught" || item.verdict === "allowed")
      ? "pass"
      : "fail";
  const reason = !valid
    ? "Invalid control observations."
    : observations.length !== controls.length
      ? "Control inventory changed."
      : !complete
        ? "One or more controls were inconclusive."
        : undefined;
  return { outcome, controls, reason } as const;
}
