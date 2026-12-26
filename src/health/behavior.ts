import type { BrowserPlan, Comparison, Evidence } from "./evidence.ts";
import type { HealthReport } from "./report.ts";
import type { StoryTest } from "./story-tests.ts";
import type { Story } from "./inventory.ts";

type Run = Evidence["platform"][number];

function status(run: Run | undefined, revision: string, books: readonly string[]) {
  if (!run) return "Missing";
  if (!revision || !books.length || books.some((book) => run.revisions?.[book] !== revision))
    return "Older";
  if (run.checks.some((c) => c.outcome === "error")) return "Error";
  if (run.checks.some((c) => c.outcome === "fail")) return "Failed";
  if (!run.checks.length || !run.version || run.checks.some((c) => c.outcome !== "pass"))
    return "Unknown";
  return "Passed";
}

/** Separate the breadth of a run (suites) from the number of comparisons.
 * A hundred assertions on one page cannot fill in an absent browser. */
export function browserCoverage(
  platform: readonly Run[],
  revision: string,
  books: readonly string[],
  browserPlan: BrowserPlan,
) {
  const engines = Object.entries(browserPlan.engines);
  const suites = Object.entries(browserPlan.suites).map(([suite, name]) => {
    const results = engines.map(([browser, engine]) => {
      const run = platform.find((v) => v.browser === browser && v.suite === suite);
      const state = status(run, revision, books);
      return {
        browser,
        engine,
        state,
        durationMs: state === "Older" ? undefined : run?.durationMs,
        passed: run?.checks.filter((c) => c.outcome === "pass").length ?? 0,
        count: run?.checks.filter((c) => c.outcome === "pass" || c.outcome === "fail").length ?? 0,
      };
    });
    return { suite, name, results };
  });
  const totals = engines.map(([browser, name]) => {
    const cells = suites.flatMap((s) => s.results.filter((c) => c.browser === browser));
    const passed = cells.filter((c) => c.state === "Passed").length;
    const failed = cells.filter((c) => c.state === "Failed" || c.state === "Error").length;
    return { browser, name, passed, failed, open: cells.length - passed - failed };
  });
  const current = suites.flatMap((s) =>
    s.results.filter((c) => c.state !== "Older" && c.state !== "Missing"),
  );
  return {
    suites,
    totals,
    checked: current.reduce((n, c) => n + c.count, 0),
    passed: current.reduce((n, c) => n + c.passed, 0),
  };
}

/** Measured wall time per browser and suite. Parallel runs can overlap. */
export function suiteTimings(behavior: ReturnType<typeof browserCoverage>) {
  return behavior.suites
    .flatMap(({ suite, name, results }) =>
      results.flatMap(({ browser, engine, state, durationMs }) =>
        durationMs === undefined || state === "Older" || state === "Missing"
          ? []
          : [{ suite, name, browser, engine, state, durationMs }],
      ),
    )
    .sort((a, b) => b.durationMs - a.durationMs);
}

/**
 * Group stories by book and full Storybook title. A play function describes
 * authored steps. Only a current run with a matching book and story ID
 * supplies browser evidence. A suite-wide check belongs to no single story.
 */
export function componentResults<Book extends string>(report: HealthReport<Book>) {
  const { inventory, verification, behavior, revision } = report;
  const current = new Set(
    behavior.suites.flatMap(({ suite, results }) =>
      results
        .filter((r) => r.state !== "Older" && r.state !== "Missing")
        .map((r) => r.browser + "/" + suite),
    ),
  );
  type Row = { story: Story<Book>; checks: Comparison<Book>[]; test?: StoryTest };
  const byStory = new Map<string, Row | undefined>();
  const byTitle = new Map<string, { id: string; book: Book; title: string; rows: Row[] }>();
  for (const story of inventory.stories) {
    const { book, title } = story;
    const id = book + "/" + title;
    let component = byTitle.get(id);
    if (!component) {
      component = { id, book, title, rows: [] };
      byTitle.set(id, component);
    }
    const row: Row = { story, checks: [] };
    component.rows.push(row);
    // An ambiguous story ID cannot prove either example was exercised.
    const key = book + "/" + story.id;
    byStory.set(key, byStory.has(key) ? undefined : row);
  }
  for (const run of report.storyRuns ?? []) {
    if (run.revision !== revision) continue;
    for (const test of run.tests) {
      const row = byStory.get(run.book + "/" + test.id);
      if (row) row.test = test;
    }
  }
  for (const run of verification.platform) {
    if (
      !current.has(run.browser + "/" + run.suite) ||
      !run.revisions ||
      Object.values(run.revisions).some((r) => r !== revision)
    )
      continue;
    for (const check of run.checks) {
      if (!check.renderer || !check.storyId || run.revisions[check.renderer] !== revision) continue;
      const match = byStory.get(check.renderer + "/" + check.storyId);
      if (!match) continue;
      // An interrupted browser launch cannot supply a verified pass.
      match.checks.push(
        !run.version && check.outcome === "pass" ? { ...check, outcome: "unknown" } : check,
      );
    }
  }
  return Array.from(byTitle.values(), (component) => {
    const { rows } = component;
    const checks = rows.flatMap((row) => row.checks);
    const passed = checks.filter((c) => c.outcome === "pass").length;
    const failed = checks.filter((c) => c.outcome === "fail" || c.outcome === "error").length;
    return {
      ...component,
      played: rows.filter(({ story }) => story.play).length,
      passed,
      failed,
      pending: checks.length - passed - failed,
    };
  });
}
