import type { ComponentsManifest, StoryIndex } from "storybook/internal/types";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compareInventories, readStorybookComponents } from "./components.ts";

interface Doc {
  id: string;
  title: string;
  name: string;
  summary?: string;
  error?: { name: string };
}
interface Tools {
  componentManifest: ComponentsManifest;
  docsManifest: { docs: Record<string, Doc> };
}
export interface AuditOptions {
  /** "all" also requires docs for stories without the manifest tag. */
  stories?: "manifest" | "all";
  /** JSON output of Storybook Tools docs list with story IDs. */
  toolsFile?: string;
}

function read<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** A reader, a generated snippet and the CLI should refer to the same story.
 * Malformed or missing inputs throw. Mismatches across usable artifacts
 * are collected so the caller can report them alongside local policy. */
export function auditStorybook(build: string, options: AuditOptions = {}) {
  const index = read<StoryIndex>(join(build, "index.json"));
  const { components, docgen } = readStorybookComponents(build);
  const entries = Object.values(index.entries);
  const stories = entries.filter((e) => e.type === "story");
  const indexed = stories.filter((e) => options.stories === "all" || e.tags?.includes("manifest"));
  const pages = entries.filter(
    (e) => e.type === "docs" && e.tags?.includes("manifest") && e.tags.includes("unattached-mdx"),
  );
  const file = join(build, "manifests/docs.json");
  const docs =
    pages.length || existsSync(file) ? read<{ docs: Record<string, Doc> }>(file).docs : {};
  const tools = options.toolsFile
    ? read<{ manifests: Tools }>(options.toolsFile).manifests
    : undefined;
  if (options.toolsFile && (!tools?.componentManifest?.components || !tools.docsManifest?.docs))
    throw new Error("Expected a Storybook Tools inventory with components and docs.");

  const failures: string[] = [];
  const fail = (message: string) => failures.push(message);
  if (!stories.length) fail("No stories in the Storybook index.");
  if (!components.length) fail("No component entries in the Storybook manifest.");
  for (const [key, entry] of Object.entries(index.entries)) {
    if (key !== entry.id) fail(key + ": mismatched Storybook index ID");
  }
  const owners = new Map<string, string>();
  for (const component of components) {
    if (component.error) fail(component.id + ": " + component.error.name);
    for (const story of component.stories) {
      if (story.error) fail(story.id + ": " + story.error.name);
      const previous = owners.get(story.id);
      if (previous) fail(story.id + ": duplicate story in " + previous + " and " + component.id);
      owners.set(story.id, component.id);
      const entry = index.entries[story.id];
      if (entry?.type !== "story") continue;
      if (entry.name !== story.name) fail(story.id + ": story name differs from the index");
      if (entry.importPath !== component.path)
        fail(story.id + ": story path differs from the index");
    }
  }
  compareInventories(
    new Set(indexed.map((e) => e.id)),
    new Set(owners.keys()),
    "indexed manifest story",
    "component manifest story",
    fail,
  );
  compareInventories(
    new Set(pages.map((e) => e.id)),
    new Set(Object.keys(docs)),
    "indexed manifest doc",
    "docs manifest",
    fail,
  );
  for (const [key, doc] of Object.entries(docs)) {
    if (doc.error) fail(key + ": " + doc.error.name);
    const entry = index.entries[key];
    if (key !== doc.id || entry?.title !== doc.title || entry.name !== doc.name)
      fail(key + ": docs identity differs from the index");
  }
  if (tools) {
    const cli = tools.componentManifest.components;
    compareInventories(
      new Set(components.map((c) => c.id)),
      new Set(Object.keys(cli)),
      "built component",
      "tools component",
      fail,
    );
    for (const component of components) {
      const found = cli[component.id];
      if (!found) continue;
      if (
        found.id !== component.id ||
        found.name !== component.name ||
        found.description !== component.description
      )
        fail(component.id + ": tools component identity or description differs from the build");
      const expected = new Map(component.stories.map((s) => [s.id, s.name]));
      const actual = new Set<string>();
      for (const story of found.stories) {
        if (actual.has(story.id)) fail(story.id + ": duplicate tools story");
        actual.add(story.id);
        if (expected.has(story.id) && expected.get(story.id) !== story.name)
          fail(story.id + ": tools story name differs from the build");
      }
      compareInventories(new Set(expected.keys()), actual, "built story", "tools story", fail);
    }
    const listed = tools.docsManifest.docs;
    compareInventories(
      new Set(Object.keys(docs)),
      new Set(Object.keys(listed)),
      "built docs",
      "tools docs",
      fail,
    );
    for (const [key, doc] of Object.entries(docs)) {
      const found = listed[key];
      if (
        found &&
        (found.id !== key ||
          found.name !== doc.name ||
          found.title !== doc.title ||
          found.summary !== doc.summary)
      )
        fail(key + ": tools docs identity or summary differs from the build");
    }
  }
  return { components, docgen, entries, stories, docs: Object.values(docs), failures };
}
