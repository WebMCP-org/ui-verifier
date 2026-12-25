import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { HealthReport } from "./report.ts";
import type { StoryIndex } from "storybook/internal/types";

/** Verify every build's revision and actual story IDs before replacing
 * any snapshots. This only accepts complete, readable source inventories. */
export function updateHealthBuilds<Book extends string>(
  data: HealthReport<Book>,
  directories: Record<Book, string>,
) {
  const books = Object.keys(directories) as Book[];
  if (
    !books.length ||
    !data.revision ||
    data.inventory.unsupported.length ||
    data.verification.problems.length
  )
    throw new Error("Resolve inventory or verification problems before updating health snapshots.");
  const targets = books.map((book) => {
    const dir = directories[book];
    const target = join(dir, "health.json");
    const stored = JSON.parse(readFileSync(target, "utf8"));
    if (stored.schemaVersion !== data.schemaVersion || stored.revision !== data.revision)
      throw new Error("Rebuild the " + book + " Storybook before updating health.json");
    const index: StoryIndex = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
    const ids = Object.values(index.entries)
      .filter((e) => e.type === "story")
      .map((e) => e.id)
      .sort();
    const actual = data.inventory.stories
      .filter((s) => s.book === book)
      .map((s) => s.id)
      .sort();
    if (!ids.length || JSON.stringify(ids) !== JSON.stringify(actual))
      throw new Error("The story inventory differs from the " + book + " index.json");
    return target;
  });
  const json = JSON.stringify(data) + "\n";
  for (const file of targets) {
    const tmp = file + "." + process.pid + ".tmp";
    writeFileSync(tmp, json);
    renameSync(tmp, file);
  }
}
