import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { HealthReport } from "./report.ts";
import { isRecord, isStringList, records } from "../json.ts";
import { readStoryIndex, storyIds } from "../storybook/story-index.ts";

/** With a book ID, also confirm this preview owns exactly those stories. */
export function readHealthRevision(directory: string, book?: string) {
  const value: unknown = JSON.parse(readFileSync(join(directory, "health.json"), "utf8"));
  if (!isRecord(value) || typeof value.revision !== "string" || !value.revision.trim())
    throw new Error("Missing health revision in " + directory);
  if (book !== undefined) {
    if (!book.trim() || !isRecord(value.inventory) || !records(value.inventory.stories))
      throw new Error("Expected a book and a story inventory in health.json.");
    checkInventory(directory, book, value.inventory.stories);
  }
  return value.revision;
}

function checkInventory(
  directory: string,
  book: string,
  stories: readonly { book?: unknown; id?: unknown }[],
) {
  const ids = storyIds(readStoryIndex(directory));
  const actual = stories.filter((s) => s.book === book).map((s) => s.id);
  if (!ids.length || !isStringList(actual) || JSON.stringify(ids) !== JSON.stringify(actual.sort()))
    throw new Error("The story inventory differs from the " + book + " index.json");
}

/** Verify every build's revision and actual story IDs before replacing
 * any snapshots. This only accepts complete, readable source inventories. */
export function updateHealthBuilds<Book extends string>(
  data: HealthReport<Book>,
  directories: Record<Book, string>,
) {
  const books = Object.entries<string>(directories);
  if (
    !books.length ||
    !data.revision ||
    data.inventory.unsupported.length ||
    data.verification.problems.length
  )
    throw new Error("Resolve inventory or verification problems before updating health snapshots.");
  const targets = books.map(([book, dir]) => {
    const target = join(dir, "health.json");
    const stored: unknown = JSON.parse(readFileSync(target, "utf8"));
    if (
      !isRecord(stored) ||
      stored.schemaVersion !== data.schemaVersion ||
      stored.revision !== data.revision
    )
      throw new Error("Rebuild the " + book + " Storybook before updating health.json");
    checkInventory(dir, book, data.inventory.stories);
    return target;
  });
  const json = JSON.stringify(data) + "\n";
  for (const file of targets) {
    const tmp = file + "." + process.pid + ".tmp";
    writeFileSync(tmp, json);
    renameSync(tmp, file);
  }
}
