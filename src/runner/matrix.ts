import { readHealthRevision } from "../health/builds.ts";
import type { Browser, BrowserContextOptions, LaunchOptions, Page } from "playwright";
import { isDeepStrictEqual } from "node:util";
import { renameSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { isPreviewRequest, serveStorybook, type PreviewOptions } from "./preview-server.ts";
import { browsers, withBrowser, type Engine } from "./browser.ts";

export type Outcome = "pass" | "fail" | "unknown" | "error";
export type Check = {
  browser: Engine;
  suite: string;
  renderer?: string;
  storyId?: string;
  outcome: Outcome;
  label?: string;
  expected?: unknown;
  observed?: unknown;
  reason?: string;
};
type Location = { renderer?: string; storyId?: string };
export interface SuiteContext {
  page: Page;
  engine: Engine;
  tab: string;
  /** Keys match the supplied books. A build without a revision is absent. */
  revisions: Readonly<Record<string, string>>;
  open: (
    book: string,
    id: string,
    globals?: string,
    mode?: "played" | "story" | "docs",
    args?: string,
  ) => Promise<void>;
  /** Attach only serializable, non-sensitive values. Comparisons use strict deep equality. */
  check: (
    label: string,
    observed: unknown,
    expected: unknown,
    metadata?: Record<string, unknown>,
  ) => void;
  capture: (name: string) => Promise<void>;
  error: (reason: string, location?: Location) => void;
}
export type BrowserSuite = (context: SuiteContext) => Promise<void>;
export interface MatrixOptions {
  books: Record<string, PreviewOptions & { directory: string; revision?: string }>;
  suites: Record<string, BrowserSuite>;
  selected?: readonly string[];
  /** Number of concurrent headless suites. Firefox uses one process per worker. Headed suites run in series. */
  concurrency?: number;
  engines?: readonly Engine[];
  /** Playwright process settings, for example headed Firefox under Xvfb. */
  launchOptions?: (engine: Engine) => LaunchOptions;
  context?: (engine: Engine, suite: string) => BrowserContextOptions;
  /** Replace the default addon readiness check for a plain Storybook. */
  ready?: (page: Page, book: string, id: string) => Promise<void>;
  review?: (suite: string, checks: readonly Check[], error: SuiteContext["error"]) => void;
  out?: string;
  screenshots?: string;
  log?: (message: string) => void;
}
const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 350);

async function runWorkers(
  engine: Engine,
  launch: LaunchOptions | undefined,
  count: number,
  worker: (browser: Browser) => Promise<void>,
) {
  if (engine !== "firefox" || count === 1) {
    await withBrowser(engine, launch, (browser) =>
      Promise.all(Array.from({ length: count }, () => worker(browser))),
    );
    return;
  }

  // Firefox shares active pointer capture across contexts in one process.
  // A click in a sibling page can release a drag before its own pointerup.
  // Keep each worker's browser alive for its whole share of the queue.
  const results = await Promise.allSettled(
    Array.from({ length: count }, () => withBrowser(engine, launch, worker)),
  );
  // Never close the shared preview or finish the report while peers are busy.
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

/** Run independent suites against static previews. Persist the selection before
 * launching any engine so an interrupted rerun cannot inherit a stale pass. */
export async function runBrowserMatrix(options: MatrixOptions) {
  const { books, suites, concurrency = 1, log: write = () => {} } = options;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    throw new Error("Expected a positive integer for concurrency.");
  const selected = Array.from(options.selected ?? Object.keys(suites));
  const engines = options.engines
    ? Array.from(options.engines)
    : Object.keys(browsers).filter((key): key is Engine => Object.hasOwn(browsers, key));
  const valid = (names: readonly string[]) =>
    names.length > 0 &&
    new Set(names).size === names.length &&
    names.every((k) => typeof k === "string" && /^[a-zA-Z][\w-]*$/.test(k));
  if (
    !valid(selected) ||
    !valid(engines) ||
    !valid(Object.keys(books)) ||
    !selected.every((k) => Object.hasOwn(suites, k)) ||
    !engines.every((k) => Object.hasOwn(browsers, k))
  )
    throw new Error("Expected nonempty sets of known, distinct books, suites and browsers.");

  // Publish only finished suites. An interruption must leave unfinished work
  // missing, even when part of a suite has already reported a passing check.
  const plan: { engine: Engine; suite: string; checks: Check[]; durationMs?: number }[] =
    engines.flatMap((engine) => selected.map((suite) => ({ engine, suite, checks: [] })));
  const servers = new Map<string, ReturnType<typeof serveStorybook>>();
  const versions: Record<string, string> = {};
  const revisions: Record<string, string> = {};
  for (const [book, { directory, revision }] of Object.entries(books)) {
    const file = resolve(directory, "health.json");
    if (revision) revisions[book] = revision;
    else if (existsSync(file)) revisions[book] = readHealthRevision(directory);
  }
  Object.freeze(revisions);
  const started = new Date().toISOString();
  const initial: Check[] = [];
  const report = {
    schemaVersion: 1,
    started,
    selected,
    engines,
    versions,
    revisions,
    results: initial,
    timings: [] as { browser: Engine; suite: string; durationMs: number }[],
  };
  function save() {
    report.results = plan.flatMap((entry) => entry.checks);
    report.timings = plan.flatMap(({ engine: browser, suite, durationMs }) =>
      durationMs === undefined ? [] : [{ browser, suite, durationMs }],
    );
    if (!options.out) return;
    mkdirSync(dirname(options.out), { recursive: true });
    const next = options.out + "." + process.pid + ".tmp";
    writeFileSync(next, JSON.stringify(report, null, 2) + "\n");
    renameSync(next, options.out);
  }
  save();

  async function exercise(name: Engine, browser: Browser, suite: string) {
    const context = await browser.newContext({
      viewport: { width: 800, height: 720 },
      locale: "en-US",
      reducedMotion: "reduce",
      serviceWorkers: "block",
      ...options.context?.(name, suite),
    });
    const rows: Check[] = [];
    let renderer: string | undefined;
    let storyId: string | undefined;
    let origin: string | undefined;
    function log(outcome: Outcome, details: Partial<Check>) {
      rows.push({ renderer, storyId, ...details, browser: name, suite, outcome });
      if (outcome !== "pass")
        write(name + " " + suite + " " + JSON.stringify(details).slice(0, 380));
    }
    const error: SuiteContext["error"] = (reason, location) =>
      log("error", { reason: reason.slice(0, 350), ...location });
    // One suite can navigate through several stories. Keep the first
    // occurrence per story, even when a later action throws.
    const errors = new Set<string>();
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror", (event) => {
        const reason = message(event);
        const key = JSON.stringify([renderer, storyId, reason]);
        if (errors.has(key)) return;
        errors.add(key);
        error(reason);
      });
      await context.route("**/*", (route) => {
        if (isPreviewRequest(route.request().url(), origin)) return route.continue();
        return route.abort();
      });
      const open: SuiteContext["open"] = async (
        kind,
        id,
        globals = "theme:light",
        viewMode = "story",
        storyArgs,
      ) => {
        const config = books[kind];
        if (!Object.hasOwn(books, kind) || !config) throw new Error("Unknown Storybook " + kind);
        // Pending metadata requests in WebKit reject on a second navigation.
        if (name === "webkit" && origin)
          await page.waitForLoadState("networkidle", { timeout: 24000 });
        // Register the pending server before yielding. Two suites can be
        // the first to open the same book.
        const pending = servers.get(kind) ?? serveStorybook(config.directory, config);
        servers.set(kind, pending);
        origin = (await pending).base;
        renderer = kind;
        storyId = id;
        const url = new URL("/iframe.html", origin);
        url.search = new URLSearchParams(
          viewMode === "played"
            ? { viewMode: "story", globals, id }
            : { viewMode, embed: "true", globals, id },
        ).toString();
        if (storyArgs) url.searchParams.set("args", storyArgs);
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 24000 });
        if (viewMode !== "docs") {
          if (options.ready) await options.ready(page, kind, id);
          else
            await page.waitForFunction((id) => window.__uiVerifier?.storyId === id, id, {
              timeout: 24000,
            });
        }
        await page.evaluate(() => document.fonts.ready.then(() => {}));
      };
      const check: SuiteContext["check"] = (label, observed, expected, metadata = {}) => {
        log(isDeepStrictEqual(observed, expected) ? "pass" : "fail", {
          ...metadata,
          renderer,
          storyId,
          label,
          expected,
          observed,
        });
      };
      async function capture(label: string) {
        if (!options.screenshots) return;
        if (!/^[\w .-]+$/.test(label))
          throw new Error("Expected a screenshot name without path separators.");
        const path = resolve(options.screenshots, name, suite, label + ".png");
        mkdirSync(dirname(path), { recursive: true });
        await page.screenshot({ path, animations: "disabled" });
      }
      const tab = name === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
      const run = suites[suite];
      if (!run) throw new Error("Missing browser suite " + suite);
      await run({ page, open, check, capture, engine: name, tab, error, revisions });
      options.review?.(suite, [...rows], error);
      if (!rows.length) log("unknown", { reason: "No comparisons completed." });
    } catch (cause) {
      error(message(cause));
    } finally {
      await context.close().catch((cause) => error(message(cause)));
    }
    return rows;
  }
  try {
    for (const name of engines) {
      const jobs = plan.filter((entry) => entry.engine === name);
      try {
        const launch = options.launchOptions?.(name);
        // A new window on the same display can steal focus or move the
        // pointer mid-gesture even when each suite has its own context.
        const workers = launch?.headless === false ? 1 : Math.min(jobs.length, concurrency);
        const queue = jobs.values();
        await runWorkers(name, launch, workers, async (browser) => {
          versions[name] = browser.version();
          for (const job of queue) {
            const { suite } = job;
            // Measure this context, independently of concurrent suites and queue time.
            const start = performance.now();
            try {
              job.checks = await exercise(name, browser, suite);
            } catch (cause) {
              // A context can fail to open without invalidating a sibling.
              job.checks = [{ browser: name, suite, outcome: "error", reason: message(cause) }];
              write(name + " " + suite + " " + message(cause));
            }
            job.durationMs = Math.round(performance.now() - start);
            const passed = job.checks.filter((r) => r.outcome === "pass").length;
            write([name, suite, passed, "of", job.checks.length, "passed"].join(" "));
            save();
          }
        });
      } catch (error) {
        const reason = message(error).split("\n")[0];
        write(name + " " + reason);
        const missing = jobs.filter((job) => !job.checks.length);
        // Closing the browser can also fail after the last comparison.
        for (const job of missing.length ? missing : jobs.slice(-1))
          job.checks.push({ browser: name, suite: job.suite, outcome: "error", reason });
      } finally {
        save();
      }
    }
  } finally {
    // Startup failures have already been attributed to their callers.
    await Promise.all(
      [...servers.values()].map((server) =>
        server.then(
          (s) => s.close(),
          () => {},
        ),
      ),
    );
    save();
  }
  const { results } = report;
  const exitCode = results.some((r) => r.outcome === "error")
    ? 3
    : results.some((r) => r.outcome === "fail")
      ? 1
      : !results.length || results.some((r) => r.outcome === "unknown")
        ? 2
        : 0;
  return { report, exitCode };
}
