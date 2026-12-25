import type { BrowserPlan, Evidence } from "./evidence.ts";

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
