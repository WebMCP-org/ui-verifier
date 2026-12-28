import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isCount, isRecord, isStringList, records } from "../json.ts";
import { compareStories, viewportSignals, type StoryComparison, type Viewport } from "./signals.ts";
import type { Story } from "./inventory.ts";

export interface ComparisonSource<Book extends string> {
  book: Book;
  file?: string;
  command?: string;
  story?: readonly string[];
  filter?: string;
  viewports: readonly Viewport[];
  engine?: string;
  theme?: "light" | "dark";
  repeats?: number;
  now?: number;
}

export interface ComparisonHealth {
  status: "Unmeasured" | "Older build" | "Incomplete" | "Complete";
  book: string;
  command?: string;
  engine: string;
  theme: string;
  summary?: StoryComparison;
  retried?: number;
}

/** Ignore every stored conclusion. Rebuild the comparison from the requested
 * stories and digest columns, matched to the current build and environment. */
export function readComparison(
  folder: string,
  revision: string,
  stories: readonly Story[],
  source: ComparisonSource<string>,
  problems: string[],
): ComparisonHealth {
  const {
    file = "comparison.json",
    book,
    command,
    engine = "chromium",
    viewports,
    theme = "light",
    repeats = 2,
    now,
    story,
    filter,
  } = source;
  const base = { book, command, engine, theme };
  const path = join(folder, file);
  if (!existsSync(path)) return { ...base, status: "Unmeasured" };
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      !isRecord(data) ||
      data.schemaVersion !== 1 ||
      typeof data.revision !== "string" ||
      !data.revision
    )
      throw new Error("Missing comparison revision.");
    if (data.revision !== revision) return { ...base, status: "Older build" };
    const signals = viewportSignals(viewports);
    if (
      data.book !== book ||
      data.engine !== engine ||
      data.theme !== theme ||
      data.now !== now ||
      typeof data.version !== "string" ||
      !data.version.trim() ||
      !isDeepStrictEqual(data.viewports, viewports) ||
      !isRecord(data.input) ||
      !isDeepStrictEqual(data.input.signals, signals) ||
      !records(data.input.observations)
    )
      throw new Error("Comparison environment changed.");
    const known = new Set(stories.filter((item) => item.book === book).map((item) => item.id));
    const expected = story ? [...story] : [...known].filter((id) => !filter || id.includes(filter));
    const observations = data.input.observations.map(({ id, samples }) => {
      if (
        typeof id !== "string" ||
        !known.has(id) ||
        !Array.isArray(samples) ||
        samples.length !== repeats ||
        !samples.every(isStringList) ||
        samples.some((sample) => sample.some((s) => !/^[a-f0-9]{64}$/u.test(s)))
      )
        throw new Error("Missing or invalid capture.");
      return { id, samples };
    });
    if (
      (story && filter !== undefined) ||
      !isDeepStrictEqual(observations.map((o) => o.id).sort(), expected.sort())
    )
      throw new Error("Different story selection.");
    if (
      !records(data.retries) ||
      data.retries.some(
        (item) =>
          typeof item.id !== "string" ||
          !expected.includes(item.id) ||
          !isCount(item.repeat) ||
          item.repeat >= repeats ||
          (item.stage !== "opening" && item.stage !== "final") ||
          !viewports.some((v) => v.width === item.width && v.height === item.height),
      )
    )
      throw new Error("Invalid comparison retry.");
    return {
      ...base,
      status: "Complete",
      retried: data.retries.length,
      summary: compareStories({ signals, observations }),
    };
  } catch {
    problems.push("Incomplete story comparison. Recapture every selected story for this build.");
    return { ...base, status: "Incomplete" };
  }
}
