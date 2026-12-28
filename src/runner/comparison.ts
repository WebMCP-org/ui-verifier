import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { writeReport } from "./output.ts";
import { readHealthRevision } from "../health/builds.ts";
import { compareStories, viewportSignals, type Viewport } from "../health/signals.ts";
import { readStoryIndex, storyIds } from "../storybook/story-index.ts";
import type { Engine } from "./browser.ts";
import type { BrowserSuite, MatrixOptions } from "./matrix.ts";
import { captureBatch, type Capture, type StoryReady } from "./comparison-batch.ts";
import { confirmStory } from "./ready.ts";
import { treeDigest, viewportDigest } from "./fingerprints.ts";

export interface ComparisonOptions extends Pick<
  MatrixOptions,
  "launchOptions" | "concurrency" | "log"
> {
  book?: string;
  out?: string;
  prove?: boolean;
  timeout?: number;
  /** Retry only isolated readiness timeouts once, with this wait in milliseconds. */
  retryTimeout?: number;
  engine?: Engine;
  story?: readonly string[];
  filter?: string;
  viewports?: readonly Viewport[];
  repeats?: number;
  theme?: "light" | "dark";
  /** Optional fixed instant, in milliseconds since the Unix epoch. */
  now?: number;
  sandboxAssets?: readonly string[];
  /** On a Storybook without the addon, confirm identity and successful
   * completion at the requested stage. Throw on any uncertainty. */
  ready?: StoryReady;
}

function buildIdentity(directory: string) {
  const revision = existsSync(join(directory, "health.json"))
    ? readHealthRevision(directory)
    : undefined;
  const hash = createHash("sha256");
  for (const name of ["index.json", "iframe.html", "ui-verifier.json"]) {
    const file = join(directory, name);
    if (existsSync(file)) hash.update(name).update(readFileSync(file));
  }
  return { revision, manifest: hash.digest("hex") };
}

function targets(directory: string, { story, filter }: ComparisonOptions) {
  const ids = storyIds(readStoryIndex(directory));
  if (story && filter !== undefined) throw new Error("Choose either story IDs or a filter.");
  const selected = story ? [...story] : ids.filter((id) => !filter || id.includes(filter));
  const known = new Set(ids);
  if (
    selected.length < 2 ||
    new Set(selected).size !== selected.length ||
    selected.some((id) => !known.has(id))
  )
    throw new Error("Select at least two distinct stories from index.json.");
  return selected.sort();
}

/** Measure opening and final states in separate browser contexts. Never
 * discard a broken story or treat a timeout as a distinctive measurement. */
export async function compareStorybook(directory: string, options: ComparisonOptions = {}) {
  writeReport(options.out);
  const {
    engine = "chromium",
    book = "preview",
    theme = "light",
    repeats = 2,
    now,
    viewports = [{ width: 800, height: 720 }],
    ready,
    launchOptions,
    concurrency = 4,
    log,
  } = options;
  if (theme !== "light" && theme !== "dark") throw new Error("Choose light or dark.");
  if (!Number.isSafeInteger(repeats) || repeats < 2 || repeats > 20)
    throw new Error("Specify 2 to 20 repeats.");
  if (now !== undefined && !Number.isFinite(new Date(now).getTime()))
    throw new Error("Invalid fixed time.");
  const signals = viewportSignals(viewports);
  if (options.prove && signals.length > 8)
    throw new Error("Choose up to two viewports for a proof.");
  const build = buildIdentity(directory);
  const observations = targets(directory, options).map((id) => ({
    id,
    samples: Array.from({ length: repeats }, () => Array<string>(signals.length).fill("")),
  }));
  const jobs = new Map<string, { capture: Capture; run: BrowserSuite }>();
  // Repeat the entire selection before revisiting a story.
  for (let repeat = 0; repeat < repeats; repeat++) {
    for (const [index, viewport] of viewports.entries()) {
      for (const [row, { id, samples }] of observations.entries()) {
        const sample = samples[repeat];
        if (!sample) throw new Error("Missing repeat.");
        for (const stage of ["opening", "final"] as const) {
          const opening = stage === "opening";
          const suite = `sample-${repeat}-${index}-${row}-${stage}`;
          jobs.set(suite, {
            capture: { id, repeat, width: viewport.width, height: viewport.height, stage },
            run: async ({ page, open, check }) => {
              await page.setViewportSize(viewport);
              if (now !== undefined) await page.clock.setFixedTime(now);
              await open(book, id, "theme:" + theme, opening ? "story" : "played");
              if (!ready) await confirmStory(page, id, opening);
              const column = index * 3;
              sample[column + (opening ? 0 : 1)] = await viewportDigest(page);
              if (!opening) sample[column + 2] = await treeDigest(page);
              if (!ready) await confirmStory(page, id, opening);
              check("Preview identity", new URL(page.url()).searchParams.get("id"), id);
            },
          });
        }
      }
    }
  }
  const { started, revisions, version, retries } = await captureBatch({
    books: { [book]: { directory, sandboxAssets: options.sandboxAssets } },
    jobs,
    engine,
    concurrency,
    launchOptions,
    log,
    ready,
    timeout: options.timeout ?? 24000,
    retryTimeout: options.retryTimeout,
    context: () => ({ timezoneId: "UTC", colorScheme: theme, deviceScaleFactor: 1 }),
  });
  const after = buildIdentity(directory);
  if (
    after.revision !== build.revision ||
    after.manifest !== build.manifest ||
    revisions[book] !== build.revision
  )
    throw new Error("Storybook changed during capture. Rebuild and retry.");
  const input = { signals, observations };
  const certificate = options.prove
    ? (await import("../lean/comparison.ts")).proveComparison(
        build.revision ?? build.manifest,
        input,
      )
    : undefined;
  const result = {
    schemaVersion: 1 as const,
    started,
    retries,
    ...build,
    book,
    engine,
    version,
    theme,
    now,
    viewports,
    input,
    comparison: compareStories(input),
    certificate,
  };
  writeReport(options.out, result);
  return result;
}
