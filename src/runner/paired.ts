import type { Page } from "playwright";
import type { CalibrationPlan, ControlObservation } from "../policy/calibration.ts";
import {
  calibratePairs,
  planPairs,
  replaySteps,
  type Edits,
  type Pairing,
  type PairObservation,
  type PairStep,
} from "../policy/pairs.ts";
import type { BrowserScenario } from "./calibration.ts";
import type { BrowserSuite } from "./matrix.ts";

export interface BrowserPairing {
  plan: Pairing;
  /** Apply both edits, read both witnesses, then reverse only the named edits
   * and read both again. The inspector never receives the planted edits. */
  prepare: (
    page: Page,
    applied: Edits,
    restored: readonly string[],
  ) => Promise<{ before: Edits; after: Edits }>;
}

export function pairedSuites(
  name: string,
  scenario: BrowserScenario,
  plan: CalibrationPlan,
  register: (id: string, suite: BrowserSuite) => void,
) {
  const { pairing, storyId, book, globals, viewport, inspect } = scenario;
  if (!pairing) throw new Error("Declare reversible edits for " + name + " before enabling pairs.");
  const prepare = pairing.prepare;
  const config = structuredClone(pairing.plan);
  const { included } = planPairs(plan, config);
  if (!included.length) throw new Error("No independent pairs for " + name);
  const observations = new Map<string, PairStep[]>();
  const cases = included.map((prediction, index) => {
    const suite = "paired-" + name + "-" + index;
    const { edits } = prediction;
    register(suite, async ({ engine, open, page, check, capture }) => {
      if (viewport) await page.setViewportSize(viewport);
      const steps: PairStep[] = [];
      observations.set(engine + "/" + suite, steps);
      async function measure(applied: Edits, restored: readonly string[]) {
        // The preceding inspection may itself have navigated or submitted.
        await open(book, storyId, globals);
        const { before, after } = await prepare(page, applied, restored);
        const expected = applied.map((id) => plan.controls.find((c) => c.id === id)?.witness);
        const actual = applied.map((id, i) =>
          restored.includes(id) ? config.changes[id]?.restored : expected[i],
        );
        const active =
          before.length === 2 &&
          after.length === 2 &&
          expected.every((value, i) => before[i] === value && after[i] === actual[i]);
        check("Both edit witnesses", active, true);
        await capture(suite + "-" + steps.length);
        const checks = active ? await inspect(page) : [];
        const step = structuredClone({ applied, restored, before, after, checks });
        steps.push(step);
        return step;
      }
      const first = await measure(edits, []);
      for (const { applied, restored } of replaySteps(plan, config, prediction, first))
        await measure(applied, restored);
    });
    return { suite, edits };
  });
  function grade(
    engine: string,
    singles: ControlObservation[],
    error: (suite: string, count: number) => string | undefined,
  ) {
    const evidence = cases.map(({ suite, edits }): PairObservation => {
      const steps = observations.get(engine + "/" + suite) ?? [];
      return { edits, steps, error: error(suite, steps.length) };
    });
    return { plan: config, evidence, ...calibratePairs(plan, config, singles, evidence) };
  }
  return { count: cases.length, grade };
}
