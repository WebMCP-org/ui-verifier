import { resolve } from "node:path";
import { exitCode, type Report } from "../policy/report.ts";
import { readStoryIndex, storyIds } from "../storybook/story-index.ts";

function integer(input: number, max: number) {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > max)
    throw new Error(`Expected an integer from 1 to ${max}.`);
  return n;
}

export interface StorySelection {
  theme?: string;
  story?: readonly string[];
  filter?: string;
  width?: number;
  height?: number;
  workers?: number;
  timeout?: number;
  sandboxAssets?: readonly string[];
  stop?: () => boolean;
}

export function selectStories(dir: string, values: StorySelection) {
  const { theme = "dark" } = values;
  if (theme !== "dark" && theme !== "light") throw new Error("Choose --theme light or dark.");
  const viewport = {
    width: integer(values.width ?? 320, 8192),
    height: integer(values.height ?? 780, 8192),
  };
  const workers = integer(values.workers ?? 4, 16);
  const timeout = integer(values.timeout ?? 15000, 120000);
  const root = resolve(dir);
  const index = readStoryIndex(root);
  const ids = storyIds(index);
  if (values.story?.length && values.filter) throw new Error("Choose --story or --filter.");
  const selected = values.story?.length
    ? [...new Set(values.story)].sort()
    : ids.filter((id) => !values.filter || id.includes(values.filter));
  if (!selected.length) throw new Error("No stories matched the requested targets.");
  return { root, theme, viewport, workers, timeout, ids, index, selected } as const;
}

export function storyResults(
  reports: Report[],
  coverage?: Report,
  elements?: Record<string, string[]>,
) {
  const findings = [...(coverage?.findings ?? []), ...reports.flatMap((run) => run.findings)];
  const counts = Object.fromEntries(
    ["pass", "fail", "unknown", "error", "not_applicable"].map((key) => [
      key,
      findings.filter((f) => f.outcome === key).length,
    ]),
  );
  return {
    schemaVersion: 1 as const,
    exitCode: exitCode(findings),
    counts,
    coverage,
    elements,
    reports,
  };
}
