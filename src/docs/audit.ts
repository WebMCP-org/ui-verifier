import { readStoryIndex, type Entries } from "../storybook/story-index.ts";
import { isRecord } from "../json.ts";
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

type Components = ReturnType<typeof readStorybookComponents>["components"];
type Docs = Record<string, Doc>;
type Fail = (message: string) => void;

export interface AuditOptions {
  /** "all" also requires docs for stories without the manifest tag. */
  stories?: "manifest" | "all";
  /** JSON output of Storybook Tools docs list with story IDs. */
  toolsFile?: string;
}

function read(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function hasName(value: unknown): value is Record<string, unknown> & { id: string; name: string } {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string";
}
function isDoc(value: unknown): value is Doc {
  return (
    hasName(value) &&
    typeof value.title === "string" &&
    (value.summary === undefined || typeof value.summary === "string") &&
    (value.error === undefined || (isRecord(value.error) && typeof value.error.name === "string"))
  );
}
function readDocs(manifest: unknown): Docs {
  if (!isRecord(manifest) || !isRecord(manifest.docs))
    throw new Error("Expected a Storybook docs manifest.");
  const docs: Docs = Object.create(null);
  for (const [key, entry] of Object.entries(manifest.docs)) {
    if (!isDoc(entry)) throw new Error("Invalid docs manifest entry: " + key);
    docs[key] = entry;
  }
  return docs;
}

function checkStories(components: Components, index: Entries, fail: Fail) {
  const owners = new Map<string, string>();
  for (const component of components) {
    if (component.error) fail(component.id + ": " + component.error.name);
    for (const story of component.stories) {
      if (story.error) fail(story.id + ": " + story.error.name);
      const previous = owners.get(story.id);
      if (previous) fail(story.id + ": duplicate story in " + previous + " and " + component.id);
      owners.set(story.id, component.id);
      const entry = index[story.id];
      if (entry?.type !== "story") continue;
      if (entry.name !== story.name) fail(story.id + ": story name differs from the index");
      if (entry.importPath !== component.path)
        fail(story.id + ": story path differs from the index");
    }
  }

  return new Set(owners.keys());
}

function checkDocs(docs: Docs, index: Entries, fail: Fail) {
  for (const [key, doc] of Object.entries(docs)) {
    if (doc.error) fail(key + ": " + doc.error.name);
    const entry = index[key];
    if (key !== doc.id || entry?.title !== doc.title || entry.name !== doc.name)
      fail(key + ": docs identity differs from the index");
  }
}

function checkListedStories(component: Components[number], stories: unknown, fail: Fail) {
  if (!Array.isArray(stories) || !stories.every(hasName))
    throw new Error("Expected a list of stories for " + component.id);
  const expected = new Map(component.stories.map((s) => [s.id, s.name]));
  const actual = new Set<string>();
  for (const story of stories) {
    if (actual.has(story.id)) fail(story.id + ": duplicate tools story");
    actual.add(story.id);
    if (expected.has(story.id) && expected.get(story.id) !== story.name)
      fail(story.id + ": tools story name differs from the build");
  }
  compareInventories(new Set(expected.keys()), actual, "built story", "tools story", fail);
}

function checkListedComponents(components: Components, cli: Record<string, unknown>, fail: Fail) {
  compareInventories(
    new Set(components.map((c) => c.id)),
    new Set(Object.keys(cli)),
    "built component",
    "tools component",
    fail,
  );
  for (const component of components) {
    const found = cli[component.id];
    if (!Object.hasOwn(cli, component.id)) continue;
    if (!isRecord(found)) throw new Error("Invalid Storybook Tools component: " + component.id);
    if (
      found.id !== component.id ||
      found.name !== component.name ||
      found.description !== component.description
    )
      fail(component.id + ": tools component identity or description differs from the build");

    checkListedStories(component, found.stories, fail);
  }
}

function checkListedDocs(docs: Docs, listed: Docs, fail: Fail) {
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

function checkTools(file: string, components: Components, docs: Docs, fail: Fail) {
  const value = read(file);
  const tools = isRecord(value) ? value.manifests : undefined;
  if (
    !isRecord(tools) ||
    !isRecord(tools.componentManifest) ||
    !isRecord(tools.componentManifest.components) ||
    !isRecord(tools.docsManifest)
  )
    throw new Error("Expected a Storybook Tools inventory with components and docs.");
  checkListedComponents(components, tools.componentManifest.components, fail);
  checkListedDocs(docs, readDocs(tools.docsManifest), fail);
}

/** A reader, a generated snippet and the CLI should refer to the same story.
 * Malformed or missing inputs throw. Mismatches across usable artifacts
 * are collected so the caller can report them alongside local policy. */
export function auditStorybook(build: string, options: AuditOptions = {}) {
  const index = readStoryIndex(build);
  const { components, docgen } = readStorybookComponents(build);
  const entries = Object.values(index);
  const stories = entries.filter((e) => e.type === "story");
  const indexed = stories.filter((e) => options.stories === "all" || e.tags?.includes("manifest"));
  const pages = entries.filter(
    (e) => e.type === "docs" && e.tags?.includes("manifest") && e.tags.includes("unattached-mdx"),
  );
  const file = join(build, "manifests/docs.json");

  const docs = pages.length || existsSync(file) ? readDocs(read(file)) : {};
  const failures: string[] = [];
  const fail = (message: string) => failures.push(message);
  if (!stories.length) fail("No stories in the Storybook index.");
  if (!components.length) fail("No component entries in the Storybook manifest.");

  const owners = checkStories(components, index, fail);
  compareInventories(
    new Set(indexed.map((e) => e.id)),
    owners,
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

  checkDocs(docs, index, fail);
  if (options.toolsFile) checkTools(options.toolsFile, components, docs, fail);
  return { components, docgen, entries, stories, docs: Object.values(docs), failures };
}
