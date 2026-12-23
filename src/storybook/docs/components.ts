import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ElementDeclaration } from "./elements.ts";
import type { ComponentManifest, StoryDocsPayload } from "storybook/internal/types";

type Reference = { $ref: string };
interface Entry {
  id: string;
  name: string;
  description?: string;
  // Extra payload supplied by the web-components renderer.
  customElementsManifest?: { declaration?: ElementDeclaration };
  argTypes?: Record<string, unknown>;
  stories: Reference;
  docgen?: Reference;
  error?: ComponentManifest["error"];
}
interface Manifest {
  v: number;
  components: Record<string, Entry>;
  meta?: { docgen?: string };
}

/** Resolve only local Storybook 11 component resources. Checking both the key
 * and the pointer helps spot broken caches and renamed components. */
export function readStorybookComponents(build: string) {
  const read = (file: string) => JSON.parse(readFileSync(join(build, file), "utf8"));
  const manifest: Manifest = read("manifests/components.json");
  if (manifest.v !== 1) throw new Error("Unsupported Storybook components manifest version.");
  const components = Object.entries(manifest.components).map(([key, entry]) => {
    const { id, name } = entry;
    function service<T extends { id: string }>(
      kind: "docgen" | "story-docs",
      reference: Reference,
    ) {
      const file = "services/core/" + kind + "/" + id + ".json";
      if (
        id !== key ||
        !/^[a-z0-9_-]+$/iu.test(id) ||
        reference?.$ref !== "../" + file + "#/components/" + id
      ) {
        throw new Error("Invalid " + kind + " reference for " + key);
      }
      const result: T | undefined = read(file).components?.[id];
      if (result?.id !== id) throw new Error(id + " missing from " + kind);
      return result;
    }
    const meta = entry.docgen && service<ComponentManifest>("docgen", entry.docgen);
    const examples = service<StoryDocsPayload>("story-docs", entry.stories);
    if (meta?.path && meta.path !== examples.path)
      throw new Error(id + ": docgen and story-docs disagree about the source file");
    if (meta?.name && meta.name !== name)
      throw new Error(id + ": docgen and component manifest disagree about the name");
    const stories = Object.entries(examples.stories).map(([storyKey, story]) => {
      if (story.id !== storyKey) throw new Error(id + ": mismatched story-docs key " + storyKey);
      return story;
    });
    return {
      ...entry,
      ...meta,
      name,
      path: examples.path,
      import: examples.import,
      error: entry.error ?? meta?.error ?? examples.error,
      stories,
    };
  });
  return { components, docgen: manifest.meta?.docgen };
}

/** Check both directions. Orphaned records in a stale build are also failures. */
export function compareInventories(
  expected: ReadonlySet<string>,
  actual: ReadonlySet<string>,
  expectedLabel: string,
  actualLabel: string,
  report: (message: string) => void,
) {
  for (const value of expected) {
    if (!actual.has(value)) {
      report(`${expectedLabel} ${value}: missing from the ${actualLabel} inventory`);
    }
  }
  for (const value of actual) {
    if (!expected.has(value)) {
      report(`${actualLabel} ${value}: missing from the ${expectedLabel} inventory`);
    }
  }
}
