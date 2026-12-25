import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { checkExamples } from "../src/docs/examples.ts";

void test("examples use the installed exports and never treat an omitted input or a suppressed error as passing", () => {
  // Keep transient TSX under the package for module resolution and out of
  // the files being indexed by a concurrent typecheck.
  const results = resolve(import.meta.dirname, "../test-results");
  mkdirSync(results, { recursive: true });
  const root = mkdtempSync(resolve(results, "example-"));
  try {
    const config = resolve(root, "tsconfig.json");
    writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: {
          module: "esnext",
          moduleResolution: "bundler",
          jsx: "react-jsx",
          strict: true,
          skipLibCheck: true,
        },
      }),
    );
    const file = resolve(root, "Option.tsx");
    const snippet = (code) => "/**\n * ```tsx\n * " + code + "\n * ```\n */\n";
    writeFileSync(
      file,
      [
        snippet("<Option onPick={() => undefined} />"),
        snippet("<Option onChoose={() => undefined} />"),
        snippet("<Option onPick={choose} />"),
        snippet("// @ts-ignore\n * <Option />"),
        "export function Option(props: { onPick: () => void }) { return <button onClick={props.onPick} />; }",
      ].join(""),
    );
    const rows = checkExamples(config, [file]);
    assert.deepEqual(
      rows.map((r) => r.outcome),
      ["pass", "fail", "unknown", "unknown"],
    );
    assert.deepEqual(rows[1].source, { line: 8, column: 12 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
