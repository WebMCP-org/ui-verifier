import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isPreviewRequest, serveStorybook, type PreviewOptions } from "./preview-server.ts";
import { chromium, type BrowserContextOptions } from "playwright";
import { scanRendered, type RenderedOptions, type RenderedReview } from "./rendered.ts";

export interface ReviewOptions {
  /** A trusted Storybook, including its base path if served under a subdirectory. */
  url: string;
  filter?: string;
  concurrency?: number;
  settleMs?: number;
  timeout?: number;
  context?: BrowserContextOptions;
  /** Restrict browser requests to the preview's origin. */
  localOnly?: boolean;
  /** A positive signal that a portal-only story has painted. */
  readySelector?: string;
  scan?: RenderedOptions;
}
interface Entry {
  type: string;
  id: string;
  title?: string;
  name?: string;
}
export type ReviewedStory =
  | { id: string; status: "rendered"; observation: RenderedReview }
  | { id: string; status: "skipped"; reason: string };

/** Review the initial frame without autoplay, an addon or a particular renderer.
 * Keep index order and make every rendering gap explicit. */
export async function reviewStories({
  url,
  filter = "",
  concurrency = 4,
  settleMs = 400,
  timeout = 30_000,
  context,
  localOnly,
  readySelector = "#storybook-root > *",
  scan,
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
  const { entries } = (await response.json()) as { entries: Record<string, Entry> };
  const stories = Object.values(entries).filter(
    (entry) =>
      entry.type === "story" &&
      [entry.id, entry.title, entry.name].some((value) => value?.includes(filter)),
  );
  if (!stories.length)
    throw new Error("No stories matched" + (filter ? " " + JSON.stringify(filter) : "") + ".");
  const browser = await chromium.launch();
  const reports: ReviewedStory[] = [];
  let next = 0;
  async function worker() {
    while (next < stories.length) {
      const index = next++;
      const { id } = stories[index]!;
      const frame = new URL("iframe.html", base);
      frame.search = new URLSearchParams({ id, viewMode: "story", embed: "true" }).toString();
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        ...context,
        ...(localOnly && { serviceWorkers: "block" as const }),
      });
      try {
        if (localOnly)
          await page
            .context()
            .route("**/*", (route) =>
              isPreviewRequest(route.request().url(), base.origin)
                ? route.continue()
                : route.abort(),
            );
        const response = await page.goto(frame.href, { waitUntil: "domcontentloaded", timeout });
        if (!response?.ok()) throw new Error("Story request failed, HTTP " + response?.status());
        const error = page.locator("body.sb-show-errordisplay");
        await page.locator(readySelector).or(error).first().waitFor({ state: "attached", timeout });
        if (await error.count()) throw new Error("Storybook could not render this story.");
        await page.waitForFunction(() => document.fonts.status === "loaded", undefined, {
          timeout,
        });
        if (settleMs) await page.waitForTimeout(settleMs);
        if (await error.count()) throw new Error("Storybook reported an error after rendering.");
        const observation = await page.evaluate(scanRendered, scan ?? {});
        reports[index] = { id, status: "rendered", observation };
      } catch (error) {
        reports[index] = {
          id,
          status: "skipped",
          reason: String(error).split("\n")[0]!.slice(0, 160),
        };
      } finally {
        await page.close();
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(stories.length, concurrency) }, worker));
    return reports;
  } finally {
    await browser.close();
  }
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
  "concurrency" | "timeout" | "settleMs" | "readySelector" | "scan"
> &
  PreviewOptions & { viewport?: { width: number; height: number } };

/** Measure a whole static build for the health page. Its identity comes from the build,
 * even when newer sources already exist on disk. */
export async function reviewBuild(directory: string, options: BuildReviewOptions = {}) {
  const { sandboxAssets, viewport = { width: 1440, height: 900 }, ...scan } = options;
  const revision = () => {
    const stored = JSON.parse(readFileSync(join(directory, "health.json"), "utf8")) as {
      revision?: string;
    };
    if (typeof stored.revision !== "string" || !stored.revision)
      throw new Error("Missing health revision in " + directory);
    return stored.revision;
  };
  const before = revision();
  const server = await serveStorybook(directory, { sandboxAssets });
  try {
    const reports = await reviewStories({
      ...scan,
      url: server.base,
      localOnly: true,
      context: { viewport, reducedMotion: "reduce", colorScheme: "light" },
    });
    if (revision() !== before) throw new Error("The build changed during review.");
    return {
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
