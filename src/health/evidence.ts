import { readStructure } from "./structure.ts";
import { readContexts } from "./accessibility.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { summarizeStories } from "../runner/summary.ts";

type View = { id: string; stage?: string; digest?: string; tree?: string };
export type Issue = {
  id: string;
  rule: string;
  status: string;
  method: string;
  severity: string;
  check?: string;
  contexts?: ReturnType<typeof readContexts>;
  experimental?: boolean;
  owner: string;
  summary: string;
  remedy?: string;
  reason?: string;
};
export type Sample<Book extends string = string> = {
  kind: Book;
  theme: string;
  width: number;
  height: number;
  browser: string;
  revision?: string;
  capturedAt: string;
  stages: Record<string, number>;
  summary: ReturnType<typeof summarizeStories>;
  issues: Issue[];
  views?: View[];
};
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
type Platform<Book extends string> = {
  schemaVersion: number;
  engines: string[];
  selected: string[];
  started: string;
  revisions?: Record<string, string>;
  versions: Record<string, string>;
  results: Comparison<Book>[];
};

export interface ViewportMatch {
  stories: string[];
  accessibility: "same" | "different" | "unavailable";
}

export function sameViewport(samples: readonly Sample[]) {
  const groups: ViewportMatch[] = [];
  let compared = 0;
  const valid = (v?: string) => !!v && /^[0-9a-f]{64}$/.test(v);
  for (const [kind, runs] of Map.groupBy(samples, (s) => s.kind)) {
    // Each member of a group must match in every measured scenario in
    // one build. Different browser versions are different experiments.
    if (new Set(runs.map((r) => r.width)).size < 2) continue;
    if (
      !runs[0]?.revision ||
      !runs[0].browser ||
      runs.some((r) => r.revision !== runs[0].revision || r.browser !== runs[0].browser)
    )
      continue;
    const byId = runs.map(
      (run) =>
        new Map(
          run.views
            ?.filter((v) => v.stage === "rendered" || v.stage === "played")
            .map((v) => [v.id, v]),
        ),
    );
    const signatures = new Map<string, { id: string; tree?: string }[]>();
    for (const id of byId[0].keys()) {
      const views = byId.map((m) => m.get(id));
      const pixels = views.map((v) => v?.digest);
      if (!pixels.every(valid)) continue;
      const trees = views.map((v) => v?.tree);
      const signature = pixels.join("|");
      const group = signatures.get(signature) ?? [];
      group.push({ id: kind + "/" + id, tree: trees.every(valid) ? trees.join("|") : undefined });
      signatures.set(signature, group);
      compared++;
    }
    for (const group of signatures.values()) {
      if (group.length < 2) continue;
      const trees = new Set(group.map((r) => r.tree));
      groups.push({
        stories: group.map((r) => r.id),
        accessibility: trees.has(undefined) ? "unavailable" : trees.size > 1 ? "different" : "same",
      });
    }
  }
  return { compared, groups: groups.sort((a, b) => b.stories.length - a.stories.length) };
}

export interface BrowserPlan {
  engines: Record<string, string>;
  suites: Record<string, string>;
}

export interface EvidenceOptions<Book extends string> {
  books: readonly Book[];
  plan: BrowserPlan;
  scorecard?: string;
  structure?: string;
  /** Only pair captures from this build when supplied. */
  revision?: string;
  runs?: readonly string[];
}

/** Read the small, public part of saved checks. Later partial matrix runs
 * supersede earlier successes only for the suites and engines selected. */
export function readEvidence<Book extends string>(folder: string, options: EvidenceOptions<Book>) {
  const { plan: browserPlan } = options;
  const problems: string[] = [];
  let samples: Sample<Book>[] = [];
  const score = join(folder, options.scorecard ?? "current-scorecard.json");
  if (existsSync(score)) {
    try {
      const data = JSON.parse(readFileSync(score, "utf8")) as {
        schemaVersion: number;
        samples: (Omit<Sample<Book>, "issues"> & { issues: (Issue & { witness?: unknown })[] })[];
      };
      if (data.schemaVersion !== 1 || !data.samples.length) throw new Error("Missing samples");
      samples = data.samples.map((sample) => {
        const { kind, theme, width, height, browser, revision, stages, summary } = sample;
        if (!options.books.includes(kind) || !Array.isArray(summary.rules) || !summary.stories)
          throw new Error("Invalid sample");
        // Only project repo-authored labels, rule metadata and counts.
        // Keep captured markup, arguments, stack traces and witnesses local.
        const issues = sample.issues.map(
          ({
            id,
            rule,
            status,
            method,
            severity,
            check,
            experimental,
            witness,
            owner,
            summary,
            remedy,
            reason,
          }) => ({
            id,
            rule,
            status,
            method,
            severity,
            check,
            experimental,
            contexts: rule === "axe" ? readContexts(witness) : undefined,
            owner,
            summary,
            remedy,
            reason,
          }),
        );
        const views = sample.views?.map(({ id, stage, digest, tree }) => ({
          id,
          stage,
          digest,
          tree,
        }));
        const capturedAt = sample.capturedAt ?? statSync(score).mtime.toISOString();
        return {
          kind,
          theme,
          width,
          height,
          browser,
          revision,
          stages,
          summary,
          issues,
          views,
          capturedAt,
        };
      });
    } catch {
      problems.push(
        "Could not read the verifier scorecard. Regenerate it from the static previews.",
      );
    }
  }
  const platform = new Map<
    string,
    {
      started: string;
      browser: string;
      suite: string;
      version?: string;
      revisions?: Record<string, string>;
      checks: Comparison<Book>[];
    }
  >();
  for (const name of options.runs ?? ["platform.json"]) {
    const file = join(folder, name);
    if (!existsSync(file)) continue;
    try {
      const run = JSON.parse(readFileSync(file, "utf8")) as Platform<Book>;
      const selection = (ids: string[]) =>
        Array.isArray(ids) &&
        ids.length > 0 &&
        new Set(ids).size === ids.length &&
        ids.every((id) => typeof id === "string" && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id));
      if (
        run.schemaVersion !== 1 ||
        !Number.isFinite(Date.parse(run.started)) ||
        !selection(run.engines) ||
        !selection(run.selected) ||
        !run.engines.every((name) => Object.hasOwn(browserPlan.engines, name)) ||
        !run.selected.every((name) => Object.hasOwn(browserPlan.suites, name)) ||
        !Array.isArray(run.results) ||
        run.results.some(
          (row) =>
            !run.engines.includes(row.browser) ||
            !run.selected.includes(row.suite) ||
            !["pass", "fail", "unknown", "error"].includes(row.outcome),
        )
      )
        throw new Error("Invalid run");
      // Reconcile the requested matrix, including the suites that never
      // wrote results. A newer interrupted run supersedes older passes.
      const groups = Map.groupBy(run.results, (c) => c.browser + "/" + c.suite);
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
          const checks = list.map(
            ({ browser, suite, renderer, storyId, outcome, label, reason, guards }) => ({
              browser,
              suite,
              renderer,
              storyId,
              outcome,
              label,
              guards: Number.isSafeInteger(guards) ? guards : undefined,
              reason: reason?.split("\n")[0]?.slice(0, 160),
            }),
          );
          platform.set(key, {
            browser,
            suite,
            checks,
            version: run.versions[browser],
            revisions: run.revisions,
            started: run.started,
          });
        }
      }
    } catch {
      problems.push("Could not read " + name + ". Regenerate the browser report.");
    }
  }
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
    platform: [...platform.values()],
    problems,
  };
}

export type Evidence<Book extends string = string> = ReturnType<typeof readEvidence<Book>>;
