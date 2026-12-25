import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readStoryIndex } from "../storybook/story-index.ts";
import { readHealthRevision } from "../health/builds.ts";
import { exitCode, type Verdict } from "../policy/report.ts";
import { scanStories } from "./stories.ts";
import { scoreSample } from "./score.ts";

type Viewport = { theme: "light" | "dark"; width: number; height: number };
type StoredScan = Awaited<ReturnType<typeof scanStories>> & {
  revision?: string;
  capturedAt: string;
  captureId: string;
  filter?: string;
};

export interface ScorecardOptions {
  books: Record<string, { directory: string; label?: string; sandboxAssets?: readonly string[] }>;
  scenarios: Record<string, Viewport>;
  folder: string;
  prefix?: string;
  /** Story ID substring. Scoped captures need a distinct prefix so they cannot replace the full report. */
  filter?: string;
  /** Regenerate from the complete saved set without opening a browser. */
  read?: boolean;
  workers?: number;
  timeout?: number;
  stop?: () => boolean;
  log?: (message: string) => void;
  /** Replay command shown alongside each witness. */
  cli?: readonly string[];
  brand?: string;
  note?: string;
  /** Trusted local stylesheet to define the dashboard's --health-* variables. */
  css?: string;
}

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const quote = (arg: string) =>
  /^[a-zA-Z0-9._/-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'";
function save(file: string, text: string) {
  const temp = file + "." + process.pid + ".tmp";
  writeFileSync(temp, text);
  renameSync(temp, file);
}

/** Keep the full, local evidence and a searchable HTML file side by side.
 * CI sees the engine's verdict across every original finding, including index
 * checks and exceptions. The Storybook health view shares a smaller projection. */
export async function runScorecard(options: ScorecardOptions) {
  const {
    books,
    scenarios,
    folder,
    prefix = "current",
    filter,
    log,
    workers,
    timeout = 48000,
    css = "",
    cli = ["verify-ui"],
    brand,
    note,
  } = options;
  if (filter !== undefined && (!filter.trim() || prefix === "current")) {
    throw new Error("A focused scan needs a nonempty story filter and a separate prefix.");
  }
  const targets = Object.entries(scenarios).flatMap(([key, viewport]) =>
    Object.entries(books).map(([kind, book]) => ({
      book,
      kind,
      viewport,
      name: [prefix, key, kind].join("-") + ".json",
    })),
  );
  if (
    !targets.length ||
    ![prefix, ...Object.keys(scenarios), ...Object.keys(books)].every((k) =>
      /^[a-zA-Z0-9][\w-]*$/u.test(k),
    )
  )
    throw new Error("Supply named books, scenarios and a file prefix.");
  if (new Set(targets.map((t) => t.name)).size !== targets.length)
    throw new Error("Use distinct book and scenario filenames.");
  if (/<\/style/iu.test(css)) throw new Error("Expected a stylesheet.");
  const labels = Object.fromEntries(
    Object.entries(books).map(([kind, book]) => [kind, book.label ?? kind]),
  );
  const target = join(folder, prefix + "-scorecard");
  mkdirSync(folder, { recursive: true });
  const samples = [];
  const findings: Verdict[] = [];
  const captureId = crypto.randomUUID();
  let replayId: string | undefined;
  if (!options.read) {
    save(target + ".json", JSON.stringify({ schemaVersion: 1, samples: [], captureId }) + "\n");
    save(target + ".html", "<!doctype html><title>Storybook verification</title>Scan incomplete.");
  }
  for (const { book, kind, viewport, name } of targets) {
    const { directory, sandboxAssets = [] } = book;
    const { width, height, theme } = viewport;
    const entries = readStoryIndex(directory);
    const index = filter
      ? Object.fromEntries(Object.entries(entries).filter(([id]) => id.includes(filter)))
      : entries;
    const file = join(folder, name);
    const command = [
      ...cli,
      "stories",
      directory,
      "--theme",
      theme,
      "--width",
      String(width),
      "--height",
      String(height),
      "--fingerprint",
      ...sandboxAssets.flatMap((asset) => ["--sandbox-assets", asset]),
      "--timeout",
      String(timeout),
    ]
      .map(quote)
      .join(" ");
    let scan: StoredScan;
    if (options.read) {
      scan = read(file);
      if (scan.filter !== filter)
        throw new Error("Saved story selection differs from the requested filter.");
      replayId ??= scan.captureId;
      if (!replayId || scan.captureId !== replayId || !scan.capturedAt)
        throw new Error("Expected a single complete capture in " + folder);
    } else {
      log?.("Scanning " + kind + " at " + width + " × " + height + "…");
      const snapshot = join(directory, "health.json");
      const revision = (): string | undefined =>
        existsSync(snapshot) ? readHealthRevision(directory) : undefined;
      const before = revision();
      const run = await scanStories(directory, {
        ...viewport,
        filter,
        sandboxAssets,
        fingerprint: true,
        workers,
        timeout,
        stop: options.stop,
      });
      if (before !== revision()) throw new Error("The build changed during the scan.");
      scan = { ...run, filter, revision: before, capturedAt: new Date().toISOString(), captureId };
      save(file, JSON.stringify(scan) + "\n");
    }
    const sample = scoreSample(scan, index, {
      kind,
      ...viewport,
      name,
      command,
      revision: scan.revision,
      capturedAt: scan.capturedAt,
    });
    findings.push(...(scan.coverage?.findings ?? []));
    for (const report of scan.reports) findings.push(...report.findings);
    const { summary } = sample;
    log?.(
      [
        kind + " " + theme,
        summary.stories + " stories",
        summary.failed + " with failures",
        summary.unknown + " with unknowns",
        summary.errors + " with errors",
      ].join(" · "),
    );
    samples.push(sample);
  }
  const data = { schemaVersion: 1 as const, exitCode: exitCode(findings), samples };
  const template = readFileSync(new URL("../../assets/scorecard.html", import.meta.url), "utf8");
  const html = template
    .replace("<!-- data -->", () =>
      JSON.stringify({ ...data, labels, brand, note }).replaceAll("<", "\\u003c"),
    )
    .replace("/* tokens */", () => css);
  save(target + ".html", html);
  save(target + ".json", JSON.stringify(data, null, 2) + "\n");
  log?.("Open " + target + ".html");
  return data;
}
