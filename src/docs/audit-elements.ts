import { isDeepStrictEqual } from "node:util";
import type { readStorybookComponents } from "./components.ts";
import type { ElementModule } from "./elements.ts";

type Components = ReturnType<typeof readStorybookComponents>["components"];
type Manifest = { modules: readonly ElementModule[] };

function tagged(manifest: Manifest) {
  return manifest.modules.flatMap((m) =>
    (m.declarations ?? []).flatMap((d) => (d.tagName ? [[d.tagName, d] as const] : [])),
  );
}

/** Compare public package declarations, the served manifest and the metadata
 * behind Storybook Controls. A composite story can have no primary element. */
export function auditElements(expected: Manifest, served: Manifest, components: Components) {
  const sources = tagged(expected);
  const published = tagged(served);
  const definitions = new Map(sources);
  const built = new Map(published);
  const failures: string[] = [];
  if (!sources.length || sources.length !== definitions.size || published.length !== built.size)
    failures.push("Empty or duplicate custom element definitions");
  for (const [tag, definition] of definitions) {
    if (!built.has(tag)) failures.push(tag + ": missing from the built custom element definitions");
    else if (!isDeepStrictEqual(definition, built.get(tag)))
      failures.push(tag + ": built definition differs from the package");
    for (const field of [
      "attributes",
      "events",
      "members",
      "slots",
      "cssParts",
      "cssProperties",
      "cssStates",
    ]) {
      const values = definition[field] ?? [];
      if (
        !Array.isArray(values) ||
        values.some((value) => typeof value?.name !== "string") ||
        new Set(values.map((item) => item.name)).size !== values.length
      )
        failures.push(tag + ": unnamed or duplicate " + field);
    }
  }
  for (const tag of built.keys())
    if (!definitions.has(tag)) failures.push(tag + ": extra built definition");
  const documented = new Set<string>();
  for (const component of components) {
    const definition = component.customElementsManifest?.declaration;
    if (!definition && !definitions.has(component.name) && !component.docgen) continue;
    if (
      !definition?.tagName ||
      (definitions.has(component.name) && definition.tagName !== component.name) ||
      !isDeepStrictEqual(definition, definitions.get(definition.tagName))
    )
      failures.push(component.id + ": missing or stale element metadata in docgen");
    else documented.add(definition.tagName);
  }
  return { definitions, documented, failures };
}
