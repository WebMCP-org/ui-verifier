import { existsSync, readFileSync } from "node:fs";
import { isRecord, records, isStringList, isMember, isCount } from "../json.ts";
import type { Engine } from "../runner/browser.ts";

const engineNames = { chromium: "Chromium", firefox: "Firefox", webkit: "WebKit" } satisfies Record<
  Engine,
  string
>;

/** Project just the measurements needed by the dashboard. Raw browser errors,
 * repeated matches within a story and known component pairs stay local. */
type Group = {
  kind: "Row sizes" | "Nested surfaces" | "Part ownership";
  label: string;
  variants: { detail: string; stories: string[] }[];
};

function label(value: unknown) {
  if (!value || typeof value !== "string") throw new Error("Expected a label.");
  return value;
}
function count(value: unknown) {
  if (!isCount(value)) throw new Error("Expected a count.");
  return value;
}

function project<Book extends string>(sample: Record<string, unknown>, books: readonly Book[]) {
  const { book, revision, capturedAt, viewport, checked, skipped, unreadableStylesheets } = sample;
  const isEngine = (engine: unknown): engine is Engine =>
    typeof engine === "string" && Object.hasOwn(engineNames, engine);
  if (!isEngine(sample.engine) || !isMember(books, book))
    throw new Error("Unknown browser or Storybook.");
  if (
    !isRecord(viewport) ||
    !records(skipped) ||
    !records(sample.errors) ||
    !records(sample.rows) ||
    !records(sample.boundaries) ||
    !records(sample.anatomy)
  )
    throw new Error("Incomplete structure review.");
  const pages = new Set<string>();
  const setup = new Set<string>();
  for (const { id, source } of sample.errors) {
    if (source === "page") pages.add(label(id));
    else if (source === "bootstrap") setup.add(label(id));
    else throw new Error("Unknown error source.");
  }
  const groups: Group[] = [];
  function variant(detail: unknown, ids: unknown) {
    if (!isStringList(ids)) throw new Error("Expected story IDs.");
    return { detail: label(detail), stories: [...new Set(ids.map(label))] };
  }
  for (const row of sample.rows) {
    if (!records(row.variants)) throw new Error("Missing row variants.");
    if (row.variants.length > 1)
      groups.push({
        kind: "Row sizes",
        label: label(row.label),
        variants: row.variants.map((v) => variant(v.shape, v.stories)),
      });
  }
  const nested = new Map<string, Group>();
  let known = 0;
  for (const edge of sample.boundaries) {
    if (edge.classification === "component-anatomy") {
      known++;
      continue;
    }
    const pair = label(edge.outer) + " → " + label(edge.inner);
    const group: Group = nested.get(pair) ?? { kind: "Nested surfaces", label: pair, variants: [] };
    if (!isStringList(edge.outerEffects) || !isStringList(edge.innerEffects))
      throw new Error("Missing style effects.");
    const effects = [edge.outerEffects, edge.innerEffects]
      .map((e) => e.map(label).join(" + "))
      .join(" → ");
    group.variants.push(
      variant(effects + " · " + count(edge.emptySpacing) + "px spacing", edge.stories),
    );
    nested.set(pair, group);
  }
  groups.push(...nested.values());
  for (const part of sample.anatomy)
    groups.push({
      kind: "Part ownership",
      label: label(part.host) + " → " + label(part.part),
      variants: [variant(label(part.tag), part.stories)],
    });
  return {
    book,
    engine: engineNames[sample.engine],
    pageErrors: [...pages],
    setupErrors: [...setup],
    revision: label(revision),
    capturedAt: label(capturedAt),
    viewport: { width: count(viewport.width), height: count(viewport.height) },
    checked: count(checked),
    skipped: skipped.map(({ id }) => label(id)),
    unreadableStylesheets: count(unreadableStylesheets),
    known,
    groups,
  };
}

export type Structure<Book extends string> = ReturnType<typeof project<Book>>;

export function readStructure<Book extends string>(
  path: string,
  books: readonly Book[],
  problems: string[],
): Structure<Book>[] {
  if (!existsSync(path)) return [];
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      !isRecord(value) ||
      value.schemaVersion !== 2 ||
      !records(value.samples) ||
      !value.samples.length
    )
      throw new Error("Invalid storybook sample.");
    const samples = value.samples.map((sample) => project(sample, books));
    const ids = samples.map((s) => JSON.stringify([s.book, s.engine]));
    if (new Set(ids).size !== ids.length) throw new Error("Duplicate storybook sample.");
    return samples;
  } catch {
    problems.push("Could not read the structure report. Regenerate the rendered review.");
    return [];
  }
}
