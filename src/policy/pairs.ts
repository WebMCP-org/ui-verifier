import { isRecord, isStringList, records } from "../json.ts";
import {
  calibrate,
  type CalibrationPlan,
  type ControlObservation,
  type Failure,
} from "./calibration.ts";
import { planPairs, type Edits, type Pairing, type PairPrediction } from "./pair-plan.ts";
import { readChecks, signature } from "./readings.ts";

export { planPairs, type Edits, type Pairing, type PairPrediction } from "./pair-plan.ts";

export interface PairStep {
  /** Witnesses always follow application order. Read both edits together. */
  applied: Edits;
  restored: readonly string[];
  before: Edits;
  after: Edits;
  checks: ControlObservation["checks"];
}

export interface PairObservation {
  edits: Edits;
  steps: readonly PairStep[];
  error?: string;
}

export interface PairResult {
  prediction: PairPrediction;
  observed: readonly Failure[];
  verdict:
    | "allowed"
    | "caught"
    | "masked"
    | "missed"
    | "false-alarm"
    | "wrong-reason"
    | "order-dependent"
    | "repair-failed"
    | "inconclusive";
  /** Each named edit was undone in isolation, revealing the other defect. */
  replayed: readonly string[];
  /** A single planted defect produced this same complete vector. */
  indistinguishableFrom?: string;
  reason?: string;
}

interface Stage {
  applied: Edits;
  restored: readonly string[];
  /** When absent compare against the forward pair. */
  compareWith?: string;
}

const same = (left: readonly string[], right: readonly string[]) =>
  isStringList(left) && left.length === right.length && left.every((s, i) => s === right[i]);

function active(
  plan: CalibrationPlan,
  pairing: Pairing,
  step: PairStep,
  applied: Edits,
  restored: readonly string[],
) {
  if (!isRecord(step) || !same(step.applied, applied) || !same(step.restored, restored))
    return false;
  const before = applied.map(
    (id) => plan.controls.find((control) => control.id === id)?.witness ?? "",
  );
  const after = applied.map((id, i) =>
    restored.includes(id) ? (pairing.changes[id]?.restored ?? "") : (before[i] ?? ""),
  );
  return same(step.before, before) && same(step.after, after);
}

function matches({ expected }: PairPrediction, observed: readonly Failure[]) {
  return (
    observed.length === expected.length &&
    expected.every((test) => observed.some((f) => f.id === test.id && test.codes.includes(f.code)))
  );
}

/** Reproduce in reverse order, then undo each visible cause separately and
 * finally both. Two checks can report different members of the same pair. */
export function replaySteps(
  plan: CalibrationPlan,
  pairing: Pairing,
  prediction: PairPrediction,
  first: PairStep,
): Stage[] {
  const { edits, expected } = prediction;
  if (prediction.category !== "competing" || !active(plan, pairing, first, edits, [])) return [];
  const { reason, observed } = readChecks(
    new Map(plan.checks.map((c) => [c.id, c.coverage])),
    first.checks,
  );
  if (reason || !matches(prediction, observed)) return [];
  const visible = new Set<string>();
  for (const { id, codes } of expected) {
    if (codes.length < 2) continue;
    const code = first.checks.find((check) => check.id === id)?.code;
    for (const edit of edits) {
      const control = plan.controls.find((item) => item.id === edit);
      if (control?.failures.some((item) => item.id === id && item.code === code)) visible.add(edit);
    }
  }
  if (!visible.size) return [];
  const applied: Edits = [edits[1], edits[0]];
  const result: Stage[] = [{ applied, restored: [] }];
  for (const id of visible) {
    const remaining = edits[0] === id ? edits[1] : edits[0];
    result.push({ applied, restored: [id], compareWith: remaining });
  }
  result.push({ applied, restored: edits, compareWith: pairing.baseline });
  return result;
}

function inspectPair(
  plan: CalibrationPlan,
  pairing: Pairing,
  singles: readonly ControlObservation[],
  prediction: PairPrediction,
  row: PairObservation | undefined,
) {
  const { edits, expected } = prediction;
  const required = new Map(plan.checks.map(({ id, coverage }) => [id, coverage]));
  const result: PairResult = { prediction, observed: [], verdict: "inconclusive", replayed: [] };
  const incomplete = (reason: string) => ({ ...result, reason });
  if (!row || row.error !== undefined || !records(row.steps))
    return incomplete("Missing, duplicated or interrupted pair.");
  const [first, ...replay] = row.steps;
  if (!first || !active(plan, pairing, first, edits, []))
    return incomplete("Both edits must be active.");
  const { observed, reason } = readChecks(required, first.checks);
  result.observed = observed;
  if (reason) return incomplete(reason);
  if (!matches(prediction, observed)) {
    result.verdict = !observed.length
      ? "missed"
      : !expected.length
        ? "false-alarm"
        : "wrong-reason";
    return result;
  }
  if (prediction.category === "competing" || prediction.category === "shared") {
    const readings = signature(first.checks);
    result.indistinguishableFrom = singles.find(
      (single) => edits.includes(single.id) && signature(single.checks) === readings,
    )?.id;
  }
  const targets = replaySteps(plan, pairing, prediction, first);
  if (targets.length !== replay.length) return incomplete("Unexpected or missing replay stages.");
  let changed: PairResult["verdict"] | undefined;
  for (const [index, target] of targets.entries()) {
    const step = replay[index];
    if (!step || !active(plan, pairing, step, target.applied, target.restored))
      return incomplete("Unconfirmed activation or restoration during replay.");
    const check = readChecks(required, step.checks);
    if (check.reason) return incomplete(check.reason);
    const reference = target.compareWith
      ? singles.find((row) => row.id === target.compareWith)?.checks
      : first.checks;
    if (!reference) return incomplete("Missing single control.");
    if (signature(step.checks) !== signature(reference))
      changed ??= index === 0 ? "order-dependent" : "repair-failed";
  }
  result.verdict = changed ?? (targets.length ? "masked" : expected.length ? "caught" : "allowed");
  if (!changed)
    result.replayed = targets.flatMap((t) => (t.restored.length === 1 ? t.restored : []));
  return result;
}

export function calibratePairs(
  plan: CalibrationPlan,
  pairing: Pairing,
  singles: readonly ControlObservation[],
  observations: readonly PairObservation[],
) {
  const { included, excluded } = planPairs(plan, pairing);
  const rows = new Map<string, PairObservation | undefined>();
  const ready = calibrate(plan, singles).outcome === "pass" && records(observations);
  if (ready) {
    for (const row of observations) {
      if (!isStringList(row.edits)) continue;
      const key = JSON.stringify(row.edits);
      rows.set(key, rows.has(key) ? undefined : row);
    }
  }
  const pairs = included.map((prediction) =>
    inspectPair(plan, pairing, singles, prediction, rows.get(JSON.stringify(prediction.edits))),
  );
  const complete =
    ready &&
    pairs.length > 0 &&
    observations.length === pairs.length &&
    pairs.every((item) => item.verdict !== "inconclusive");
  const outcome = !complete
    ? "unknown"
    : pairs.every(
          (item) =>
            item.verdict === "caught" || item.verdict === "masked" || item.verdict === "allowed",
        )
      ? "pass"
      : "fail";
  return { outcome, pairs, excluded } as const;
}
