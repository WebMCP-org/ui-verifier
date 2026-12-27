import type { Page } from "playwright";
import {
  calibrate,
  validateCalibrationPlan,
  type CalibrationPlan,
  type ControlObservation,
} from "../policy/calibration.ts";
import { runBrowserMatrix, type BrowserSuite, type MatrixOptions } from "./matrix.ts";

export interface StoryProbe {
  storyId: string;
  /** The same observations used in ordinary verification. No control ID is supplied. */
  inspect: (page: Page) => Promise<ControlObservation["checks"]>;
}

export interface BrowserScenario extends StoryProbe {
  book: string;
  plan: CalibrationPlan;
  viewport?: { width: number; height: number };
  globals?: string;
  /** Apply a trusted fixture edit and read back a small, non-sensitive witness. */
  prepare: (page: Page, control: string) => Promise<string>;
}

export interface CalibrationOptions extends Pick<
  MatrixOptions,
  "books" | "engines" | "concurrency" | "launchOptions" | "ready" | "screenshots" | "log"
> {
  scenarios: Record<string, BrowserScenario>;
}

/** Give every example a fresh page. Grade after closing the context so that
 * late page errors, launch failures and partial runs override a matching code. */
export async function runBrowserCalibration({ scenarios, ...options }: CalibrationOptions) {
  const suites = new Map<string, BrowserSuite>();
  const observations = new Map<string, ControlObservation>();
  const groups = Object.entries(scenarios).map(([name, scenario]) => {
    const { book, storyId, viewport, globals, prepare, inspect } = scenario;
    const plan = structuredClone(scenario.plan);
    // Validate before launching a browser, including empty control lists.
    validateCalibrationPlan(plan);
    const cases = plan.controls.map(({ id, witness }) => {
      if (!/^[a-zA-Z][\w-]*$/.test(name) || !/^[\w-]+$/.test(id))
        throw new Error("Use letters, numbers, underscores or hyphens in browser control names.");
      const suite = name + "-" + id;
      if (suites.has(suite)) throw new Error("Duplicate calibration suite " + suite);
      suites.set(suite, async ({ engine, page, open, check, capture }) => {
        if (viewport) await page.setViewportSize(viewport);
        await open(book, storyId, globals);
        const actual = await prepare(page, id);
        check("Control activation", actual, witness);
        await capture(suite);
        const checks = actual === witness ? await inspect(page) : [];
        observations.set(engine + "/" + suite, structuredClone({ id, witness: actual, checks }));
      });
      return { id, suite };
    });
    return { name, book, storyId, plan, cases };
  });
  const { report } = await runBrowserMatrix({
    ...options,
    suites: Object.fromEntries(suites),
    selected: [...suites.keys()],
  });
  const bySuite = Map.groupBy(report.results, (item) => item.browser + "/" + item.suite);
  const results = report.engines.flatMap((engine) =>
    groups.map(({ name, book, storyId, plan, cases }) => {
      const evidence = cases.map(({ id, suite }): ControlObservation => {
        const key = engine + "/" + suite;
        const rows = bySuite.get(key) ?? [];
        const errors = rows.filter(
          (item) => item.outcome === "error" || item.outcome === "unknown",
        );
        const row = observations.get(key);
        if (
          !row ||
          errors.length ||
          rows.length !== 1 ||
          rows[0]?.storyId !== storyId ||
          rows[0].renderer !== book
        )
          return {
            id,
            witness: row?.witness,
            checks: row?.checks ?? [],
            error: errors[0]?.reason ?? "Incomplete browser run.",
          };
        return row;
      });
      return { engine, name, book, storyId, plan, evidence, ...calibrate(plan, evidence) };
    }),
  );
  const outcome = results.some((item) => item.outcome === "unknown")
    ? "unknown"
    : results.every((item) => item.outcome === "pass")
      ? "pass"
      : "fail";
  return {
    schemaVersion: 1,
    outcome,
    started: report.started,
    versions: report.versions,
    revisions: report.revisions,
    timings: report.timings,
    results,
  } as const;
}
