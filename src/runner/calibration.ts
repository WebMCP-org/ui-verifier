import { existsSync } from "node:fs";
import { join } from "node:path";
import { readHealthRevision } from "../health/builds.ts";
import { writeReport } from "./output.ts";
import type { Page } from "playwright";
import {
  calibrate,
  validateCalibrationPlan,
  type CalibrationPlan,
  type ControlObservation,
} from "../policy/calibration.ts";
import { pairedSuites, type BrowserPairing } from "./paired.ts";
export { attributeScenario, type AttributeControl, type AttributeEdit } from "./attributes.ts";
export type { BrowserPairing } from "./paired.ts";
import { runBrowserMatrix, type BrowserSuite, type MatrixOptions } from "./matrix.ts";

export interface StoryProbe {
  storyId: string;
  /** The same observations used in ordinary verification. No control ID is supplied. */
  inspect: (page: Page) => Promise<ControlObservation["checks"]>;
}

export interface BrowserScenario extends StoryProbe {
  book: string;
  plan: CalibrationPlan;
  label?: string;
  labels?: Readonly<Record<string, string>>;
  pairing?: BrowserPairing;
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
  /** Opt into all compatible pairs, including masked-cause replays. */
  pairs?: boolean;
  /** Per engine. A larger plan is refused before launch, never truncated. */
  maxPairs?: number;
  prove?: boolean;
  out?: string;
}

/** Give every example a fresh page. Grade after closing the context so that
 * late page errors, launch failures and partial runs override a matching code. */
export async function runBrowserCalibration({
  scenarios,
  pairs = false,
  maxPairs = 500,
  prove,
  out,
  ...options
}: CalibrationOptions) {
  writeReport(out);
  const suites = new Map<string, BrowserSuite>();
  let planned = 0;
  function register(id: string, suite: BrowserSuite) {
    if (suites.has(id)) throw new Error("Duplicate calibration suite " + id);
    suites.set(id, suite);
  }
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
      register(suite, async ({ engine, page, open, check, capture }) => {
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
    const paired = pairs ? pairedSuites(name, scenario, plan, register) : undefined;
    planned += paired?.count ?? 0;
    if (pairs && (!Number.isSafeInteger(maxPairs) || planned > maxPairs))
      throw new Error(
        "The pair plan exceeds maxPairs. Narrow the scenarios or increase the limit.",
      );
    return { name, book, storyId, plan, cases, paired };
  });
  const { report } = await runBrowserMatrix({
    ...options,
    ready:
      options.ready ??
      (async (page, _, storyId) => {
        await page.waitForFunction((id) => window.__uiVerifier?.storyId === id, storyId, {
          timeout: 24000,
        });
        const complete = await page.evaluate((id) => {
          const bridge = window.__uiVerifier;
          return bridge?.storyId === id && bridge.stage === "initial" && bridge.completed;
        }, storyId);
        if (!complete) throw new Error("The initial story did not complete successfully.");
      }),
    suites: Object.fromEntries(suites),
    selected: [...suites.keys()],
  });
  const bySuite = Map.groupBy(report.results, (item) => item.browser + "/" + item.suite);
  const results = report.engines.flatMap((engine) =>
    groups.map(({ name, book, storyId, plan, cases, paired }) => {
      const error = (suite: string, count: number) => {
        const rows = bySuite.get(engine + "/" + suite) ?? [];
        const failure = rows.find((row) => row.outcome === "error" || row.outcome === "unknown");
        if (failure) return failure.reason ?? "Browser error.";
        if (
          !count ||
          rows.length !== count ||
          rows.some((row) => row.storyId !== storyId || row.renderer !== book)
        )
          return "Incomplete browser run.";
        return undefined;
      };
      const evidence = cases.map(({ id, suite }): ControlObservation => {
        const row = observations.get(engine + "/" + suite);
        const reason = error(suite, 1);
        if (!row || reason)
          return {
            id,
            witness: row?.witness,
            checks: row?.checks ?? [],
            error: reason ?? "Missing control.",
          };
        return row;
      });
      const singles = calibrate(plan, evidence);
      const pairing = paired?.grade(engine, evidence, error);
      return { engine, name, book, storyId, plan, evidence, ...singles, pairing };
    }),
  );
  const outcomes = results.flatMap((item) => [item.outcome, item.pairing?.outcome ?? "pass"]);
  const outcome = outcomes.includes("unknown")
    ? "unknown"
    : outcomes.includes("fail")
      ? "fail"
      : "pass";
  for (const [book, { directory, revision }] of Object.entries(options.books)) {
    if (revision) continue;
    const current = existsSync(join(directory, "health.json"))
      ? readHealthRevision(directory)
      : undefined;
    if (current !== report.revisions[book]) throw new Error("Preview changed during calibration.");
  }
  const certificates = [];
  if (prove && outcome !== "unknown") {
    const { proveDiagnosis } = await import("../lean/diagnosis.ts");
    for (const engine of report.engines)
      certificates.push(
        proveDiagnosis(
          JSON.stringify(report.revisions),
          results.filter((row) => row.engine === engine),
        ),
      );
  }
  const result = {
    schemaVersion: 1,
    certificates,
    outcome,
    engines: report.engines,
    pairs,
    started: report.started,
    versions: report.versions,
    revisions: report.revisions,
    timings: report.timings,
    results,
  } as const;
  writeReport(out, result);
  return result;
}
