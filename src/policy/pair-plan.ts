import { isRecord, isStringList } from "../json.ts";
import { validateCalibrationPlan, type CalibrationPlan, type Control } from "./calibration.ts";
import { named } from "./readings.ts";

export type Edits = readonly [string, string];
export interface Pairing {
  /** ID of the untouched, valid control. */
  baseline: string;
  /** Every other control declares its write set and live witness after undo.
   * Use null for a structural change that cannot be reversed independently. */
  changes: Readonly<Record<string, { targets: readonly string[]; restored: string } | null>>;
}

function predict(a: Control, b: Control) {
  const byId = Map.groupBy([...a.failures, ...b.failures], (failure) => failure.id);
  const expected = [...byId].map(([id, failures]) => ({
    id,
    codes: [...new Set(failures.map((item) => item.code))].sort(),
  }));
  const category = expected.some((item) => item.codes.length > 1)
    ? "competing"
    : expected.length < a.failures.length + b.failures.length
      ? "shared"
      : !expected.length
        ? "valid"
        : !a.failures.length || !b.failures.length
          ? "mixed"
          : "distinct";
  return { edits: [a.id, b.id], category, expected } as const;
}
export type PairPrediction = ReturnType<typeof predict>;

export function planPairs(plan: CalibrationPlan, pairing: Pairing) {
  validateCalibrationPlan(plan);
  const { baseline, changes } = pairing;
  const original = plan.controls.find((c) => c.id === baseline);
  const edited = plan.controls.filter((c) => c !== original);
  if (
    !original ||
    original.failures.length ||
    !isRecord(changes) ||
    Object.keys(changes).length !== edited.length
  )
    throw new Error("Specify a valid baseline and declare every other control.");
  for (const { id, witness } of edited) {
    const change = changes[id];
    if (
      !Object.hasOwn(changes, id) ||
      (change !== null &&
        (!change ||
          !named(change.restored) ||
          change.restored === witness ||
          !isStringList(change.targets) ||
          !change.targets.length ||
          !change.targets.every(named) ||
          new Set(change.targets).size !== change.targets.length))
    )
      throw new Error("Invalid targets or restored witness for " + id);
  }
  const included: PairPrediction[] = [];
  const excluded: { edits: Edits; reason: "structural" | "overlap" }[] = [];
  for (const [index, a] of edited.entries()) {
    for (const b of edited.slice(index + 1)) {
      const left = changes[a.id],
        right = changes[b.id];
      const edits: Edits = [a.id, b.id];
      if (!left || !right) excluded.push({ edits, reason: "structural" });
      else if (left.targets.some((key) => right.targets.includes(key)))
        excluded.push({ edits, reason: "overlap" });
      else included.push(predict(a, b));
    }
  }
  return { included, excluded };
}
