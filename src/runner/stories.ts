import { selectStories, storyResults, type StorySelection } from "./scan.ts";
import { viewportDigest, treeDigest } from "./fingerprints.ts";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { serveStorybook, verifyStory, unavailable } from "./preview-server.ts";
import { BlockedRequests, requestWarnings, restrictHTTP } from "./requests.ts";
import { report, diagnostic, type Report } from "../policy/report.ts";
import { expiryWarnings } from "../policy/exceptions.ts";
import { engineVersion, type Policy } from "../policy/resolve.ts";

interface BuildManifest {
  schemaVersion: number;
  policy: { policy: Policy; revision: string };
  stories: string[];
  elements?: Record<string, string[]>;
}

/** Verify named requirements against the complete index, independently of browser success. */
export function checkCoverage(build: BuildManifest, ids: string[]) {
  if (build.schemaVersion !== 1 || build.policy.policy.engineVersion !== engineVersion)
    throw new Error("Incompatible UI Verifier build. Rebuild the Storybook with this engine.");
  const promised = [...new Set(build.stories)];
  const missing = promised.filter((id) => !ids.includes(id));
  if (!promised.length) return;
  return report(
    { storyId: "index", inputRevision: build.policy.revision, runId: crypto.randomUUID() },
    build.policy.policy,
    build.policy.revision,
    [
      {
        ruleId: "CV01",
        outcome: missing.length ? "fail" : "pass",
        method: "source",
        subject: "index.json",
        scope: "declared story IDs",
        summary: missing.length
          ? "The build is missing required stories."
          : "All configured stories are present.",
        coverage: { promised: promised.length, present: promised.length - missing.length },
        ...(missing.length && { witness: { missing } }),
      },
    ],
    {},
    { kind: "index" },
  );
}

export interface ScanOptions extends StorySelection {
  motion?: string;
  forcedColors?: boolean;
  initial?: boolean;
  fingerprint?: boolean;
}

/** Scan a static Storybook in Chromium using one isolated page per story.
 * CLI and API callers receive the same machine-readable report. */
export async function scanStories(dir: string, values: ScanOptions = {}) {
  const { motion = "reduce" } = values;
  if (motion !== "reduce" && motion !== "no-preference")
    throw new Error("Choose --motion reduce or no-preference.");
  const { theme, viewport, workers, timeout, root, ids, selected } = selectStories(dir, values);
  const configPath = resolve(root, "ui-verifier.json");
  const build: BuildManifest | undefined = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, "utf8"))
    : undefined;
  const coverage = build && checkCoverage(build, ids);
  const reports: Report[] = [];
  const server = await serveStorybook(root, { sandboxAssets: values.sandboxAssets });
  try {
    const browser = await chromium.launch();
    try {
      const contextOptions = {
        viewport,
        colorScheme: theme,
        reducedMotion: motion,
        serviceWorkers: "block",
        forcedColors: values.forcedColors ? "active" : "none",
      } as const;
      const queue = selected.entries();
      async function worker() {
        for (const [index, id] of queue) {
          if (values.stop?.()) throw new Error("Stopped by operator.");
          if (!ids.includes(id) || !existsSync(configPath)) {
            reports[index] = unavailable(
              id,
              crypto.randomUUID(),
              ids.includes(id)
                ? "No addon metadata. Register the preset and rebuild the Storybook."
                : "Required story not present in the index.",
            );
            continue;
          }
          // A clean context also resets storage and cache, not just the current document.
          const started = performance.now();
          const page = await browser.newPage(contextOptions);
          try {
            const blocked = new BlockedRequests();
            await restrictHTTP(page.context(), server.base, (type) => blocked.add(type));
            const run = await verifyStory(page, server.base, id, theme, timeout, values.initial);
            run.environment.elapsedMs = Math.round(performance.now() - started);
            Object.assign(run.environment, blocked.fields());
            run.environment.browser = "Chromium " + browser.version();
            run.environment.forcedColors = contextOptions.forcedColors;
            if (values.fingerprint && run.environment.stage) {
              // Compare only the final viewport. Never write pixels or page text
              // to the report. Matching scenes can still have different behavior.
              try {
                run.environment.viewportDigest = await viewportDigest(page, timeout);
              } catch {
                run.environment.viewportDigest = "unavailable";
              }
              // Two identical pictures can describe different actions. Hash
              // the whole document to include dialogs mounted in portals.
              try {
                run.environment.treeDigest = await treeDigest(page, timeout);
              } catch {
                run.environment.treeDigest = "unavailable";
              }
            }
            reports[index] = run;
          } finally {
            await page.close();
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(workers, selected.length) }, worker));
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
  return storyResults(reports, coverage, build?.elements);
}

export async function stories(dir: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      story: { type: "string", multiple: true },
      initial: { type: "boolean" },
      "forced-colors": { type: "boolean" },
      "sandbox-assets": { type: "string", multiple: true },
      fingerprint: { type: "boolean" },
      motion: { type: "string", default: "reduce" },
      filter: { type: "string" },
      width: { type: "string", default: "320" },
      height: { type: "string", default: "780" },
      theme: { type: "string", default: "dark" },
      workers: { type: "string", default: "4" },
      timeout: { type: "string", default: "15000" },
      json: { type: "boolean" },
    },
  });
  const scan = await scanStories(dir, {
    theme: values.theme,
    motion: values.motion,
    width: Number(values.width),
    height: Number(values.height),
    workers: Number(values.workers),
    timeout: Number(values.timeout),
    filter: values.filter,
    story: values.story,
    fingerprint: values.fingerprint,
    initial: values.initial,
    forcedColors: values["forced-colors"],
    sandboxAssets: values["sandbox-assets"],
  });
  if (values.json) console.log(JSON.stringify(scan));
  else {
    const { coverage, reports, counts } = scan;
    for (const run of coverage ? [coverage, ...reports] : reports) {
      for (const message of expiryWarnings(run.policy, run.storyId)) console.warn(message);
      for (const f of run.findings) {
        if (f.outcome !== "pass" && f.outcome !== "not_applicable")
          console.error(run.storyId, diagnostic(f));
      }
    }
    for (const warning of requestWarnings(reports)) console.warn(warning);
    console.error(reports.length, reports.length === 1 ? "story" : "stories", counts);
  }
  return scan.exitCode;
}
