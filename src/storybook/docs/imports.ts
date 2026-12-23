/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Options, StoryDocsProvider, StoryDocsPayload } from "storybook/internal/types";
import ts from "typescript";

function imports(path: string, source: string) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  return file.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    if (statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) {
      return [];
    }
    return [{ specifier: statement.moduleSpecifier.text, text: statement.getText(file) }];
  });
}

export interface StoryImportOptions {
  /** The generated aggregate import to replace. */
  packageName: string;
  /** Root-relative directories in the public exports map, e.g. ["components/"]. */
  subpaths: readonly string[];
  include?: (importPath: string) => boolean;
}

/** Preserve the original bindings for leaf-only packages in Storybook Tools,
 * MCP, and built examples. Never modify the builder's files on disk. */
export function sourceStoryDocs({ packageName, subpaths, include }: StoryImportOptions) {
  return function restore(
    provider: StoryDocsProvider | undefined,
    { configDir }: Options,
  ): StoryDocsProvider {
    if (!provider) throw new Error("Expected a story docs provider.");
    async function rewrite(docs: StoryDocsPayload | undefined) {
      if (
        !docs?.path.startsWith("./") ||
        docs.path.split(/[\\/]/).includes("..") ||
        (include && !include(docs.path))
      )
        return docs;

      const source = await readFile(join(configDir, "..", docs.path), "utf8");
      const components = imports(docs.path, source).filter(({ specifier }) =>
        subpaths.some((prefix) => specifier.startsWith(packageName + "/" + prefix)),
      );
      // Keep unrelated stories, including those that use the package root,
      // intact when no public source import can replace it.
      if (!components.length) return docs;
      // Some helpers keep their leaf specifier in Storybook's output. Prefer
      // the complete source declaration even if Storybook reformatted it.
      const restored = new Set(components.map(({ specifier }) => specifier));
      const external = imports("imports.tsx", docs.import ?? "").filter(
        ({ specifier }) => specifier !== packageName && !restored.has(specifier),
      );
      return {
        ...docs,
        import: [...new Set([...components, ...external].map(({ text }) => text))].join("\n"),
      };
    }
    return {
      ...provider,
      async extract(inputs) {
        const results = await provider.extract(inputs);
        // The provider batches files that share the same barrel. A read failure
        // belongs to that file alone. Preserve the order and all upstream errors.
        return Promise.allSettled(
          results.map((result) =>
            result.status === "fulfilled" ? rewrite(result.value) : Promise.reject(result.reason),
          ),
        );
      },
    };
  };
}
