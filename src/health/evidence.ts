import { isCount, isMember, isRecord, isStringList, records } from "../json.ts";
import { readStructure } from "./structure.ts";
import { readSamples, sameViewport, type Sample } from "./scorecard.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Comparison<Book extends string = string> = {
  browser: string;
  suite: string;
  storyId?: string;
  renderer?: Book;
  outcome: string;
  label?: string;
  guards?: number;
  reason?: string;
};
export interface BrowserPlan {
  engines: Record<string, string>;
  suites: Record<string, string>;
}

export interface EvidenceOptions<Book extends string> {
  books: readonly Book[];
  plan: BrowserPlan;
  scorecard?: string;
  /** Use a focused result only when no full scan covers this revision. */
  focusedScorecard?: string;
  structure?: string;
  /** Only pair captures from this build when supplied. */
  revision?: string;
  runs?: readonly string[];
}

function selection(value: unknown, plan: Record<string, string>): value is string[] {
  return (
    isStringList(value) &&
    value.length > 0 &&
    new Set(value).size === value.length &&
    value.every((id) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id) && Object.hasOwn(plan, id))
  );
}

function versions(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");
}

function platformRun<Book extends string>(file: string, { books, plan }: EvidenceOptions<Book>) {
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(value) || value.schemaVersion !== 1) throw new Error("Invalid browser report.");
  const { engines, selected, started, results, revisions } = value;
  if (
    typeof started !== "string" ||
    !Number.isFinite(Date.parse(started)) ||
    !selection(engines, plan.engines) ||
    !selection(selected, plan.suites) ||
    !versions(value.versions) ||
    (revisions !== undefined && !versions(revisions)) ||
    !records(results)
  )
    throw new Error("Invalid browser plan.");

  // Validate the entire run before it is allowed to supersede an earlier result.
  const checks = results.map(
    ({ browser, suite, outcome, renderer, storyId, label, guards, reason }): Comparison<Book> => {
      if (
        !isMember(engines, browser) ||
        !isMember(selected, suite) ||
        !isMember(["pass", "fail", "unknown", "error"], outcome) ||
        (renderer !== undefined && !isMember(books, renderer)) ||
        (storyId !== undefined && typeof storyId !== "string") ||
        (label !== undefined && typeof label !== "string") ||
        (reason !== undefined && typeof reason !== "string")
      )
        throw new Error("Unexpected browser result.");
      return {
        browser,
        suite,
        outcome,
        renderer,
        storyId,
        label,
        guards: isCount(guards) ? guards : undefined,
        reason: reason?.split("\n")[0]?.slice(0, 160),
      };
    },
  );
  return {
    engines,
    selected,
    started,
    versions: value.versions,
    revisions,
    results: checks,
    timings: value.timings,
  };
}

function durations(value: unknown, results: ReadonlyMap<string, unknown>) {
  const times = new Map<string, number>();
  if (value === undefined) return times;
  if (!records(value)) return;
  for (const { browser, suite, durationMs } of value) {
    if (typeof browser !== "string" || typeof suite !== "string" || !isCount(durationMs)) return;
    const key = browser + "/" + suite;
    if (!results.has(key) || times.has(key)) return;
    times.set(key, durationMs);
  }
  return times;
}

function readPlatform<Book extends string>(
  folder: string,
  options: EvidenceOptions<Book>,
  problems: string[],
) {
  const platform = new Map<
    string,
    {
      started: string;
      browser: string;
      suite: string;
      version?: string;
      durationMs?: number;
      revisions?: Record<string, string>;
      checks: Comparison<Book>[];
    }
  >();
  for (const name of options.runs ?? ["platform.json"]) {
    const file = join(folder, name);
    if (!existsSync(file)) continue;
    try {
      const run = platformRun(file, options);
      // Reconcile the requested matrix, including the suites that never
      // wrote results. A newer interrupted run supersedes older passes.
      const groups = Map.groupBy(run.results, (c) => c.browser + "/" + c.suite);
      // A timing error must not erase a failed check or revive an older pass.
      const times = durations(run.timings, groups);
      if (!times)
        problems.push("Invalid suite timings in " + name + ". Regenerate the browser report.");
      for (const browser of run.engines) {
        for (const suite of run.selected) {
          const key = browser + "/" + suite;
          const list: Comparison<Book>[] = groups.get(key) ?? [
            {
              browser,
              suite,
              outcome: "unknown",
              reason: "This suite did not finish. Rerun it for this browser.",
            },
          ];
          const prior = platform.get(key);
          if (prior && prior.started >= run.started) continue;
          platform.set(key, {
            browser,
            suite,
            checks: list,
            version: run.versions[browser],
            durationMs: times?.get(key),
            revisions: run.revisions,
            started: run.started,
          });
        }
      }
    } catch {
      problems.push("Could not read " + name + ". Regenerate the browser report.");
    }
  }
  return [...platform.values()];
}

/** Read the small, public part of saved checks. Later partial matrix runs
 * supersede earlier successes only for the suites and engines selected. */
export function readEvidence<Book extends string>(folder: string, options: EvidenceOptions<Book>) {
  const problems: string[] = [];
  let samples: Sample<Book>[] = [];
  const paths = [options.scorecard ?? "current-scorecard.json", options.focusedScorecard];
  for (const name of paths) {
    if (!name || !existsSync(join(folder, name))) continue;
    try {
      const candidate = readSamples(join(folder, name), options.books);
      const current = candidate.some((s) => s.revision === options.revision);
      if (!samples.length || current) samples = candidate;
      if (current || !options.revision) break;
    } catch {
      problems.push(
        "Could not read the verifier scorecard. Regenerate it from the static previews.",
      );
    }
  }
  const platform = readPlatform(folder, options, problems);
  const matches = sameViewport(
    options.revision ? samples.filter((s) => s.revision === options.revision) : samples,
  );
  const structure = readStructure(
    join(folder, options.structure ?? "structure.json"),
    options.books,
    problems,
  );
  return {
    samples: samples.map(({ views, ...sample }) => ({
      ...sample,
      played: views?.filter((v) => v.stage === "played").map((v) => v.id),
    })),
    matches,
    structure,
    platform,
    problems,
  };
}

export type Evidence<Book extends string = string> = ReturnType<typeof readEvidence<Book>>;
