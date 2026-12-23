import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { serveStorybook, verifyStory, unavailable } from "./storybook/preview-server.ts";
import { report, exitCode, diagnostic, type Report } from "./report.ts";
import { engineVersion, type Policy } from "./policy.ts";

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

function integer(input: number, max: number) {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > max)
    throw new Error(`Expected an integer from 1 to ${max}.`);
  return n;
}

export interface ScanOptions {
  theme?: string;
  motion?: string;
  forcedColors?: boolean;
  initial?: boolean;
  story?: readonly string[];
  filter?: string;
  width?: number;
  height?: number;
  workers?: number;
  timeout?: number;
  fingerprint?: boolean;
  sandboxAssets?: readonly string[];
  stop?: () => boolean;
}

/** Scan a static Storybook in Chromium using one isolated page per story.
 * CLI and API callers receive the same machine-readable report. */
export async function scanStories(dir: string, values: ScanOptions = {}) {
  const { theme = "dark", motion = "reduce" } = values;
  if (motion !== "reduce" && motion !== "no-preference")
    throw new Error("Choose --motion reduce or no-preference.");
  if (theme !== "dark" && theme !== "light") throw new Error("Choose --theme light or dark.");
  const viewport = {
    width: integer(values.width ?? 320, 8192),
    height: integer(values.height ?? 780, 8192),
  };
  const workers = integer(values.workers ?? 4, 16);
  const timeout = integer(values.timeout ?? 15000, 120000);
  const root = resolve(dir);
  const { entries } = JSON.parse(readFileSync(resolve(root, "index.json"), "utf8")) as {
    entries: Record<string, { type: string; id: string }>;
  };
  const ids = Object.values(entries)
    .filter((e) => e.type === "story")
    .map((e) => e.id)
    .sort();
  if (values.story?.length && values.filter) throw new Error("Choose --story or --filter.");
  const selected = values.story?.length
    ? [...new Set(values.story)].sort()
    : ids.filter((id) => !values.filter || id.includes(values.filter));
  const configPath = resolve(root, "ui-verifier.json");
  const build: BuildManifest | undefined = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, "utf8"))
    : undefined;
  const coverage = build && checkCoverage(build, ids);
  if (!selected.length) throw new Error("No stories matched the requested targets.");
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
      let cursor = 0;
      async function worker() {
        while (cursor < selected.length) {
          const index = cursor++;
          const id = selected[index];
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
            let blocked = 0;
            await page.context().route("**/*", (route) => {
              if (
                new URL(route.request().url()).origin === server.base ||
                route.request().url().startsWith("blob:null/")
              )
                return route.continue();
              ++blocked;
              return route.abort();
            });
            const run = await verifyStory(page, server.base, id, theme, timeout, values.initial);
            run.environment.elapsedMs = Math.round(performance.now() - started);
            run.environment.blockedRequests = blocked;
            run.environment.browser = "Chromium " + browser.version();
            run.environment.forcedColors = contextOptions.forcedColors;
            if (values.fingerprint && run.environment.stage) {
              // Compare only the final viewport. Never write pixels or page text
              // to the report. Matching scenes can still have different behavior.
              try {
                const pixels = await page.screenshot({
                  animations: "disabled",
                  caret: "hide",
                  scale: "css",
                  timeout,
                });
                run.environment.viewportDigest = createHash("sha256").update(pixels).digest("hex");
              } catch {
                run.environment.viewportDigest = "unavailable";
              }
              // Two identical pictures can describe different actions. Hash
              // the whole document to include dialogs mounted in portals.
              try {
                const tree = await page.locator("body").ariaSnapshot({ timeout });
                run.environment.treeDigest = createHash("sha256").update(tree).digest("hex");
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
  const findings = [...(coverage?.findings ?? []), ...reports.flatMap((run) => run.findings)];
  const code = exitCode(findings);
  const counts = Object.fromEntries(
    ["pass", "fail", "unknown", "error", "not_applicable"].map((key) => [
      key,
      findings.filter((f) => f.outcome === key).length,
    ]),
  );
  return {
    schemaVersion: 1 as const,
    exitCode: code,
    counts,
    coverage,
    elements: build?.elements,
    reports,
  };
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
    stop: () => existsSync(".loop/STOP"),
  });
  if (values.json) console.log(JSON.stringify(scan));
  else {
    const { coverage, reports, counts } = scan;
    for (const run of coverage ? [coverage, ...reports] : reports)
      for (const f of run.findings) {
        if (f.outcome !== "pass" && f.outcome !== "not_applicable")
          console.error(run.storyId, diagnostic(f));
      }
    console.error(reports.length + " stories", counts);
  }
  return scan.exitCode;
}
