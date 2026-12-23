import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  checkMarkup,
  combineElements,
  readStorybookComponents,
  writeElements,
} from "../src/storybook/docs/index.ts";
import { previewPreferences } from "../src/storybook/workbench.ts";

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), "storybook-docs-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

void test("merged element manifests isolate local modules and preserve external references", (t) => {
  const directory = temporary(t);
  const module = {
    path: "lib/field.js",
    declarations: [
      {
        tagName: "order-field",
        superclass: { module: "lit" },
        mixins: [{ module: "lib/labels.js" }],
      },
    ],
  };
  const { file } = writeElements(directory, { schemaVersion: "1.0.0", modules: [module] });
  const input = { name: "shop", file, sourcePrefix: "lib/" };
  const result = combineElements([input, { ...input, name: "another" }]);
  assert.deepEqual(
    result.modules.map((m) => m.path),
    ["shop/lib/field.js", "another/lib/field.js"],
  );
  const field = result.modules[0].declarations[0];
  assert.equal(field.superclass.module, "lit");
  assert.equal(field.mixins[0].module, "shop/lib/labels.js");
  assert.throws(() => combineElements([input, input]), /unique package/);
});

void test("a new Storybook index cannot silently reuse a renamed component's stale documentation", (t) => {
  const dir = temporary(t);
  function write(path, value) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify(value));
  }
  const reference = (kind) => ({
    $ref: "../services/core/" + kind + "/order.json#/components/order",
  });
  write("manifests/components.json", {
    v: 1,
    components: {
      order: {
        id: "order",
        name: "Order",
        stories: reference("story-docs"),
        docgen: reference("docgen"),
      },
    },
  });
  write("services/core/docgen/order.json", {
    components: { order: { id: "order", path: "./new.ts" } },
  });
  write("services/core/story-docs/order.json", {
    components: { order: { id: "order", path: "./old.ts", stories: {} } },
  });
  assert.throws(() => readStorybookComponents(dir), /disagree/);
});

void test("example diagnostics retain source lines, while interpolated templates stay unverified", () => {
  const result = checkMarkup(
    [
      {
        path: "example.ts",
        format: "jsdoc",
        text: [
          "/**",
          " * ```html",
          ' * <p style="color:var(--shop-inkk)">Hello</p>',
          " * ```",
          " */",
        ].join("\r\n"),
      },
      {
        path: "story.ts",
        format: "template",
        text: '\nview`<order-field name="${name}"></order-field>`',
      },
    ],
    { contracts: [], tokens: ["--shop-ink"], tag: "view" },
  );
  assert.equal(result.checked, 1);
  assert.equal(result.incomplete, 1);
  assert.equal(result.findings[0].source.line, 3);
  assert.equal(result.findings[0].witness.correction, "--shop-ink");
  assert.deepEqual(result.unknown, [
    { subject: "story.ts", line: 2, reason: "Template interpolation", storyId: undefined },
  ]);
});

void test("switching back to the first toolbar choices restores OS and stylesheet defaults", () => {
  const choices = ["classic", "paper"].map((value) => ({ value, title: value }));
  const preferences = previewPreferences({
    styles: choices,
    presets: ["neutral", "forest"],
    locales: [
      { title: "English", value: "en" },
      { title: "Dutch", value: "nl" },
    ],
  });
  const root = { dataset: { project: "shop" } };
  preferences.apply(
    { theme: "dark", motion: "reduce", style: "paper", preset: "forest", locale: "nl" },
    root,
  );
  assert.deepEqual(root, {
    lang: "nl",
    dataset: { project: "shop", theme: "dark", motion: "reduce", style: "paper", preset: "forest" },
  });
  preferences.apply(preferences.initialGlobals, root);
  assert.deepEqual(root, { lang: "en", dataset: { project: "shop" } });
});
