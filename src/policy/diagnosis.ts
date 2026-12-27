import { calibrate, type CalibrationPlan, type ControlObservation } from "./calibration.ts";
import { calibratePairs, type Pairing, type PairObservation } from "./pairs.ts";
import { unique } from "./readings.ts";

export interface DiagnosisGroup {
  name: string;
  engine: string;
  book: string;
  storyId: string;
  plan: CalibrationPlan;
  evidence: readonly ControlObservation[];
  pairing?: { plan: Pairing; evidence: readonly PairObservation[] };
}

export interface DiagnosisCase {
  scenario: number;
  /** Control indices, including valid edits, for locating the witness. */
  controls: number[];
  /** Only deliberately broken edits count as defects. */
  defects: number[];
  /** Ordered by the plan. Cause zero means a pass. */
  readings: { check: number; coverage: number; cause: number }[];
}

/** A correct pass/fail gate can still be a poor diagnostic. Only the
 * scenario and complete check readings are visible to a diagnosis. */
export function diagnosisTable(groups: readonly DiagnosisGroup[]) {
  const engine = groups[0]?.engine;
  if (!engine || !unique(groups, "name") || groups.some((group) => group.engine !== engine))
    throw new Error("Use distinct scenarios from one browser.");
  const cases: DiagnosisCase[] = [];
  const scenarios = groups.map(({ name, book, storyId, plan, evidence, pairing }, scenario) => {
    if (
      calibrate(plan, evidence).outcome === "unknown" ||
      (pairing &&
        calibratePairs(plan, pairing.plan, evidence, pairing.evidence).outcome === "unknown")
    )
      throw new Error("Incomplete or inconclusive diagnosis table for " + name);
    const controls = plan.controls.map((c) => c.id);
    const checks = plan.checks.map((c) => c.id);
    const codes: string[] = [];
    const add = (ids: readonly string[], observations: ControlObservation["checks"]) => {
      const indices = ids.map((id) => controls.indexOf(id)).sort((a, b) => a - b);
      const readings = checks.map((id, check) => {
        const row = observations.find((item) => item.id === id);
        if (!row) throw new Error("Missing diagnosis reading.");
        if (row.code && !codes.includes(row.code)) codes.push(row.code);
        return { check, coverage: row.coverage, cause: row.code ? codes.indexOf(row.code) + 1 : 0 };
      });
      cases.push({
        scenario,
        controls: indices,
        defects: indices.filter((i) => plan.controls[i]?.failures.length),
        readings,
      });
    };
    for (const row of evidence) add([row.id], row.checks);
    for (const pair of pairing?.evidence ?? []) {
      const first = pair.steps[0];
      if (!first) throw new Error("Missing pair observation.");
      add(pair.edits, first.checks);
    }
    return { name, book, storyId, controls, checks, codes };
  });
  const seen = new Map<string, number>();
  let collision: [number, number] | undefined;
  // Prefer a reproducible "one defect versus both" counterexample when
  // both this and a less informative same-code collision are available.
  const isolated = new Map<string, number>();
  let masked: [number, number] | undefined;
  let misclassified: number | undefined;
  for (const [i, row] of cases.entries()) {
    if (row.readings.every((item) => !item.cause) !== !row.defects.length) misclassified ??= i;
    const key = JSON.stringify([row.scenario, row.readings]);
    if (row.controls.length === 1 && row.defects.length === 1)
      isolated.set(JSON.stringify([key, row.defects[0]]), i);
    if (row.defects.length === 2 && !masked) {
      for (const defect of row.defects) {
        const single = isolated.get(JSON.stringify([key, defect]));
        if (single !== undefined) masked ??= [single, i];
      }
    }
    const previous = seen.get(key);
    if (previous === undefined) seen.set(key, i);
    else if (JSON.stringify(cases[previous]?.defects) !== JSON.stringify(row.defects))
      collision ??= [previous, i];
  }
  const finding = {
    cases: cases.length,
    classifies: misclassified === undefined,
    misclassified,
    collision: masked ?? collision,
  };
  return { engine, scenarios, cases, finding };
}
