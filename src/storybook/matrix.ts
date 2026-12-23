import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type LaunchOptions,
  type Page,
} from "playwright";
import { isDeepStrictEqual } from "node:util";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  renameSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { isPreviewRequest, serveStorybook, type PreviewOptions } from "./preview-server.ts";

const browsers = { chromium, firefox, webkit };
export type Engine = keyof typeof browsers;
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

/** Run independent suites against static previews. Persist the selection before
 * launching any engine so an interrupted rerun cannot inherit a stale pass. */
export async function runBrowserMatrix(options: MatrixOptions) {
  const { books, suites, log: write = () => {} } = options;
  const selected = options.selected ?? Object.keys(suites);
  const engines = options.engines ?? (Object.keys(browsers) as Engine[]);
  const valid = (names: readonly string[]) =>
    names.length > 0 &&
    new Set(names).size === names.length &&
    names.every((k) => /^[a-zA-Z][\w-]*$/.test(k));
  if (
    !valid(selected) ||
    !valid(engines) ||
    !valid(Object.keys(books)) ||
    !selected.every((k) => Object.hasOwn(suites, k)) ||
    !engines.every((k) => Object.hasOwn(browsers, k))
  )
    throw new Error("Expected nonempty sets of known, distinct books, suites and browsers.");

  const results: Check[] = [];
  const servers = new Map<string, Awaited<ReturnType<typeof serveStorybook>>>();
  const versions: Record<string, string> = {};
  const revisions: Record<string, string> = {};
  for (const [book, { directory, revision }] of Object.entries(books)) {
    const file = resolve(directory, "health.json");
    if (revision) revisions[book] = revision;
    else if (existsSync(file)) revisions[book] = JSON.parse(readFileSync(file, "utf8")).revision;
  }
  Object.freeze(revisions);
  const started = new Date().toISOString();
  const report = { schemaVersion: 1, started, selected, engines, versions, revisions, results };
  function save() {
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
    const before = results.length;
    let renderer: string | undefined;
    let storyId: string | undefined;
    let origin: string | undefined;
    function log(outcome: Outcome, details: Partial<Check>) {
      results.push({ renderer, storyId, ...details, browser: name, suite, outcome });
      if (outcome !== "pass")
        write(name + " " + suite + " " + JSON.stringify(details).slice(0, 380));
    }
    const error: SuiteContext["error"] = (reason, location) =>
      log("error", { reason: reason.slice(0, 350), ...location });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors = new Set<string>();
      page.on("pageerror", (event) => errors.add(message(event)));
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
        if (!Object.hasOwn(books, kind)) throw new Error("Unknown Storybook " + kind);
        // Pending metadata requests in WebKit reject on a second navigation.
        if (name === "webkit" && origin)
          await page.waitForLoadState("networkidle", { timeout: 24000 });
        const config = books[kind]!;
        let server = servers.get(kind);
        if (!server) {
          server = await serveStorybook(config.directory, config);
          servers.set(kind, server);
        }
        origin = server.base;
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
      await suites[suite]!({ page, open, check, capture, engine: name, tab, error, revisions });
      options.review?.(suite, results.slice(before), error);
      if (results.length === before) log("unknown", { reason: "No comparisons completed." });
      for (const reason of errors) error(reason);
    } catch (cause) {
      error(message(cause));
    } finally {
      await context.close().catch((cause) => error(message(cause)));
      const rows = results.slice(before);
      write(
        [
          name,
          suite,
          rows.filter((r) => r.outcome === "pass").length,
          "of",
          rows.length,
          "passed",
        ].join(" "),
      );
      save();
    }
  }
  try {
    for (const name of engines) {
      let browser: Browser | undefined;
      // A separate profile still reads macOS's shared Firefox app data.
      // Isolate the test home too. https://github.com/microsoft/playwright/issues/42768
      const home =
        name === "firefox" && process.platform === "darwin"
          ? mkdtempSync(resolve(tmpdir(), "verifier-firefox-"))
          : undefined;
      try {
        // Create the standard directories up front. macOS gives folders it creates
        // on first use a deny-delete ACL, which prevents temporary home cleanup.
        if (home)
          for (const path of ["Library/Application Support", "Documents", "Downloads"])
            mkdirSync(resolve(home, path), { recursive: true });
        const launch = options.launchOptions?.(name);
        browser = await browsers[name].launch(
          home
            ? { ...launch, env: { ...(launch?.env ?? process.env), CFFIXED_USER_HOME: home } }
            : launch,
        );
        versions[name] = browser.version();
        for (const suite of selected) await exercise(name, browser, suite);
      } catch (error) {
        const reason = message(error).split("\n")[0];
        write(name + " " + reason);
        for (const suite of selected)
          if (!results.some((r) => r.browser === name && r.suite === suite)) {
            results.push({ browser: name, suite, outcome: "error", reason });
          }
      } finally {
        await browser?.close();
        if (home) rmSync(home, { recursive: true, force: true, maxRetries: 6 });
        save();
      }
    }
  } finally {
    await Promise.all([...servers.values()].map((server) => server.close()));
    save();
  }
  const exitCode = results.some((r) => r.outcome === "error")
    ? 3
    : results.some((r) => r.outcome === "fail")
      ? 1
      : !results.length || results.some((r) => r.outcome === "unknown")
        ? 2
        : 0;
  return { report, exitCode };
}
