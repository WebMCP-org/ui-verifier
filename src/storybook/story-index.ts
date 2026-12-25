import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StoryIndex } from "storybook/internal/types";
import { isRecord, isStringList } from "../json.ts";

// Only identity is mandatory for preview scans. Docs audits also compare labels,
// source paths and tags when present. Keep the rest of the index opaque.
type Entry = StoryIndex["entries"][string];
type Indexed = Pick<Entry, "id" | "type"> &
  Partial<Pick<Entry, "name" | "title" | "importPath" | "tags">>;
export type Entries = Record<string, Indexed>;

function validEntry(id: string, value: unknown): value is Indexed {
  return (
    isRecord(value) &&
    value.id === id &&
    !!id.trim() &&
    (value.type === "story" || value.type === "docs") &&
    [value.title, value.name, value.importPath].every(
      (v) => v === undefined || typeof v === "string",
    ) &&
    (value.tags === undefined || isStringList(value.tags))
  );
}

/** A mismatched key can turn the story displayed in a report into a different
 * one from the iframe that supplied its evidence. Reject it before rendering. */
export function parseStoryIndex(value: unknown): Entries {
  if (!isRecord(value) || !isRecord(value.entries))
    throw new Error("Expected index.json to contain Storybook entries.");
  const entries: Entries = Object.create(null);
  for (const [id, entry] of Object.entries(value.entries)) {
    if (!validEntry(id, entry))
      throw new Error("Invalid Storybook entry or mismatched ID in index.json: " + id);
    entries[id] = entry;
  }
  return entries;
}

export function readStoryIndex(directory: string) {
  return parseStoryIndex(JSON.parse(readFileSync(join(directory, "index.json"), "utf8")));
}

export function storyIds(entries: Entries) {
  return Object.values(entries)
    .filter((entry) => entry.type === "story")
    .map((entry) => entry.id)
    .sort();
}
