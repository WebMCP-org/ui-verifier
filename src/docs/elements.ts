import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, win32 } from "node:path";

export type ElementInput = {
  name: string;
  /** Scope module references local to this package. Other specifiers are external. */
  sourcePrefix?: string;
} & ({ file: string } | { manifest: object });
export interface ElementDeclaration {
  tagName?: string;
  [field: string]: unknown;
}
export interface ElementModule {
  path: string;
  declarations?: ElementDeclaration[];
}

/** Namespace only package-local modules. Keep the complete analyzer payload,
 * including fields owned by framework-specific documentation plugins. */
export function combineElements(inputs: readonly ElementInput[]) {
  const names = new Set<string>();
  const modules = inputs.flatMap((input) => {
    const { name, sourcePrefix = "src/" } = input;
    if (!name || names.has(name)) throw new Error("Expected a unique package name for " + name);
    names.add(name);
    const manifest: { modules: ElementModule[] } = JSON.parse(
      "file" in input ? readFileSync(input.file, "utf8") : JSON.stringify(input.manifest),
      (key, value) => {
        if ((key === "module" || key === "path") && typeof value === "string") {
          if (isAbsolute(value) || win32.isAbsolute(value))
            throw new Error(name + " published an absolute module path.");
          if (value.startsWith(sourcePrefix)) return name + "/" + value;
        }
        return value;
      },
    );
    if (!Array.isArray(manifest.modules) || !manifest.modules.length)
      throw new Error("Empty element manifest for " + name);
    return manifest.modules;
  });
  if (!modules.length) throw new Error("No element manifests provided.");
  return { schemaVersion: "1.0.0", modules };
}

export function writeElements(directory: string, manifest: ReturnType<typeof combineElements>) {
  const file = join(directory, "custom-elements.json");
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, JSON.stringify(manifest) + "\n");
  return { directory, file };
}
