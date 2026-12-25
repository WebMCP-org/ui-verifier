import { parseStoryIndex } from "../storybook/story-index.ts";
import { readHealthRevision } from "../health/builds.ts";
import { isPreviewRequest, serveStorybook, type PreviewOptions } from "./preview-server.ts";
import type { Browser, BrowserContextOptions, LaunchOptions, Page } from "playwright";
import { withBrowser, type Engine } from "./browser.ts";
import { scanRendered, type RenderedOptions, type RenderedReview } from "./rendered.ts";

export interface ReviewOptions {
  /** A trusted Storybook, including its base path if served under a subdirectory. */
  url: string;
  engine?: Engine;
  launchOptions?: LaunchOptions;
  filter?: string;
  concurrency?: number;
  settleMs?: number;
  timeout?: number;
  context?: BrowserContextOptions;
  /** Set Date before story modules load. Timers and animation frames keep running. */
  fixedTime?: Date;
  /** Restrict browser requests to the preview's origin. */
  localOnly?: boolean;
  /** A positive signal that a portal-only story has painted. */
  readySelector?: string;
  scan?: RenderedOptions;
  /** Extend the same local visit with a screenshot or an independent DOM observation. */
  onRendered?: (page: Page, id: string) => Promise<void>;
}
interface StartupError {
  source: "page" | "bootstrap";
  message: string;
}

export type ReviewedStory = { id: string; errors: StartupError[] } & (
  | { status: "rendered"; observation: RenderedReview }
  | { status: "skipped"; reason: string }
);

// Playwright's worker-blocking script can raise an exception before an
// opaque iframe runs any application code. Compare against a frame with
// no scripts rather than guessing from a localized error message.
async function bootstrapStacks(browser: Browser, url: URL, timeout: number) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const stacks = new Set<string>();
  try {
    page.on("pageerror", (error) => {
      if (error.name === "SecurityError" && error.stack?.includes("\n")) stacks.add(error.stack);
    });
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><iframe sandbox="allow-scripts" srcdoc="<p>Preview</p>"></iframe>',
      }),
    );
    await page.goto(url.href, { timeout });
    return stacks;
  } finally {
    await page.close();
  }
}

function firstLine(message: string, limit: number) {
  const end = message.indexOf("\n");
  return message.slice(0, end < 0 ? limit : Math.min(end, limit));
}

/** Review the initial frame without autoplay, an addon or a particular renderer.
 * Keep index order and make every rendering gap explicit. */
export async function reviewStories({
  url,
  engine = "chromium",
  launchOptions,
  filter = "",
  concurrency = 4,
  settleMs = 400,
  timeout = 30_000,
  context,
  fixedTime,
  localOnly,
  readySelector = "#storybook-root > *",
  scan,
  onRendered,
}: ReviewOptions): Promise<ReviewedStory[]> {
  if (!Number.isFinite(settleMs) || settleMs < 0)
    throw new Error("Expected a non-negative settle time.");
  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    throw new Error("Expected a positive integer for concurrency.");
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error("Expected a positive timeout.");
  const base = new URL(url);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const response = await fetch(new URL("index.json", base), {
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok)
    throw new Error("Could not read the Storybook index (HTTP " + response.status + ").");
  const entries = parseStoryIndex(await response.json());
  const stories = Object.values(entries).filter(
    (entry) =>
      entry.type === "story" &&
      [entry.id, entry.title, entry.name].some((value) => value?.includes(filter)),
  );
  if (!stories.length)
    throw new Error("No stories matched" + (filter ? " " + JSON.stringify(filter) : "") + ".");
  const blockingWorkers = !!localOnly || context?.serviceWorkers === "block";
  const reports: ReviewedStory[] = [];
  async function review(
    browser: Browser,
    id: string,
    bootstrap: ReadonlySet<string>,
  ): Promise<ReviewedStory> {
    const frame = new URL("iframe.html", base);
    frame.search = new URLSearchParams({ id, viewMode: "story", embed: "true" }).toString();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      ...context,
      ...(localOnly && { serviceWorkers: "block" as const }),
    });
    const errors: StartupError[] = [];
    page.on("pageerror", (e) => {
      const current: StartupError = {
        source:
          e.name === "SecurityError" && e.stack && bootstrap.has(e.stack) ? "bootstrap" : "page",
        message: firstLine(e.message, 200),
      };
      if (!errors.some((v) => v.message === current.message && v.source === current.source))
        errors.push(current);
    });
    try {
      if (localOnly)
        await page
          .context()
          .route("**/*", (route) =>
            isPreviewRequest(route.request().url(), base.origin) ? route.continue() : route.abort(),
          );
      if (fixedTime) await page.clock.setFixedTime(fixedTime);
      const response = await page.goto(frame.href, { waitUntil: "domcontentloaded", timeout });
      if (!response?.ok()) throw new Error("Story request failed, HTTP " + response?.status());
      const error = page.locator("body.sb-show-errordisplay");
      const checkDisplay = async () => {
        const reason = await error.evaluateAll(([body]) =>
          body
            ? body.querySelector(".sb-errordisplay #error-message")?.textContent?.trim() ||
              "Storybook could not render this story."
            : null,
        );
        if (reason) throw new Error(reason);
      };
      await page.locator(readySelector).or(error).first().waitFor({ state: "attached", timeout });
      await checkDisplay();
      await page.waitForFunction(() => document.fonts.status === "loaded", undefined, {
        timeout,
      });
      if (settleMs) await page.waitForTimeout(settleMs);
      await checkDisplay();
      const observation = await page.evaluate(scanRendered, scan ?? {});
      await onRendered?.(page, id);
      return { id, status: "rendered", observation, errors };
    } catch (error) {
      return {
        id,
        errors,
        status: "skipped",
        reason: firstLine(String(error), 160),
      };
    } finally {
      await page.close();
    }
  }

  // WebKit on macOS can stop creating fresh contexts in long runs.
  // Rotate between batches without reusing a story's page.
  const batchSize = engine === "webkit" ? 32 : stories.length;
  for (let start = 0; start < stories.length; start += batchSize) {
    const batch = stories.slice(start, start + batchSize);
    await withBrowser(engine, launchOptions, async (browser) => {
      const bootstrap = blockingWorkers
        ? await bootstrapStacks(browser, new URL("iframe.html", base), timeout)
        : new Set<string>();
      const queue = batch.entries();
      async function worker() {
        for (const [offset, { id }] of queue) {
          reports[start + offset] = await review(browser, id, bootstrap);
        }
      }
      await Promise.all(Array.from({ length: Math.min(batch.length, concurrency) }, worker));
    });
  }
  return reports;
}

export function summarizeRendered(reports: readonly ReviewedStory[]) {
  const parts = new Map<string, RenderedReview["foreign"][number] & { stories: Set<string> }>();
  const rows = new Map<string, Map<string, Set<string>>>();
  const surfaces = new Map<
    string,
    RenderedReview["boundaries"][number] & { stories: Set<string> }
  >();
  const skipped: { id: string; reason: string }[] = [];
  let unreadableStylesheets = 0;
  for (const report of reports) {
    const { id } = report;
    if (report.status === "skipped") {
      skipped.push({ id, reason: report.reason });
      continue;
    }
    const { observation } = report;
    unreadableStylesheets += observation.unreadableStylesheets;
    for (const finding of observation.foreign) {
      const key = JSON.stringify([finding.host, finding.part, finding.tag]);
      const entry = parts.get(key) ?? { ...finding, stories: new Set<string>() };
      entry.stories.add(id);
      parts.set(key, entry);
    }
    for (const row of observation.rows) {
      const shape = row.height + "px  pad " + row.padInline;
      const variants = rows.get(row.label) ?? new Map<string, Set<string>>();
      const examples = variants.get(shape) ?? new Set<string>();
      examples.add(id);
      variants.set(shape, examples);
      rows.set(row.label, variants);
    }
    for (const surface of observation.boundaries) {
      const key = JSON.stringify(surface);
      const entry = surfaces.get(key) ?? { ...surface, stories: new Set<string>() };
      entry.stories.add(id);
      surfaces.set(key, entry);
    }
  }
  return {
    checked: reports.length - skipped.length,
    errors: reports.flatMap(({ id, errors }) => errors.map((error) => ({ id, ...error }))),
    skipped,
    unreadableStylesheets,
    anatomy: [...parts.values()]
      .map((entry) => ({ ...entry, stories: [...entry.stories] }))
      .sort((a, b) => b.stories.length - a.stories.length),
    rows: [...rows]
      .map(([label, variants]) => ({
        label,
        variants: [...variants].map(([shape, stories]) => ({ shape, stories: [...stories] })),
      }))
      .sort((a, b) => b.variants.length - a.variants.length),
    boundaries: [...surfaces.values()]
      .map((entry) => ({ ...entry, stories: [...entry.stories] }))
      .sort((a, b) => b.emptySpacing - a.emptySpacing || b.stories.length - a.stories.length),
  };
}
export type ReviewSummary = ReturnType<typeof summarizeRendered>;

export type BuildReviewOptions = Pick<
  ReviewOptions,
  | "engine"
  | "launchOptions"
  | "concurrency"
  | "timeout"
  | "settleMs"
  | "readySelector"
  | "scan"
  | "onRendered"
  | "fixedTime"
  | "filter"
> &
  Pick<BrowserContextOptions, "locale" | "timezoneId"> &
  PreviewOptions & { viewport?: { width: number; height: number } };

/** Measure a whole static build for the health page. Its identity comes from the build,
 * even when newer sources already exist on disk. */
export async function reviewBuild(directory: string, options: BuildReviewOptions = {}) {
  const {
    sandboxAssets,
    viewport = { width: 1440, height: 900 },
    locale,
    timezoneId,
    ...scan
  } = options;
  const revision = () => readHealthRevision(directory);
  const before = revision();
  const server = await serveStorybook(directory, { sandboxAssets });
  try {
    const reports = await reviewStories({
      ...scan,
      url: server.base,
      localOnly: true,
      context: { viewport, reducedMotion: "reduce", colorScheme: "light", locale, timezoneId },
    });
    if (revision() !== before) throw new Error("The build changed during review.");
    return {
      engine: options.engine ?? "chromium",
      revision: before,
      capturedAt: new Date().toISOString(),
      viewport,
      ...summarizeRendered(reports),
    };
  } finally {
    await server.close();
  }
}
export type BuildReview = Awaited<ReturnType<typeof reviewBuild>>;
