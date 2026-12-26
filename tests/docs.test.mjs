import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { auditElements } from "../src/docs/audit-elements.ts";
import { auditStorybook } from "../src/docs/audit.ts";
import { checkMarkup } from "../src/docs/markup.ts";
import { combineElements, writeElements } from "../src/docs/elements.ts";
import { readStorybookComponents } from "../src/docs/components.ts";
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
  const result = combineElements([
    input,
    {
      name: "another",
      sourcePrefix: "lib/",
      manifest: { modules: [module] },
    },
  ]);
  assert.equal(module.path, "lib/field.js");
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
  assert.deepEqual(result.coverage, { complete: 1, partial: 0, skipped: 1 });
  assert.equal(result.findings[0].source.line, 3);
  assert.equal(result.findings[0].witness.correction, "--shop-ink");
  assert.deepEqual(result.unknown, [
    { subject: "story.ts", line: 2, reason: "Template interpolation", story: undefined },
  ]);
});

void test("markup counts an example once and only names an unambiguous owner", () => {
  const path = "orders.ts";
  const stories = [
    { book: "store", id: "cart--empty", path, line: 1, endLine: 4 },
    { book: "kiosk", id: "cart--empty", path: "kiosk.ts", line: 1, endLine: 4 },
    { book: "store", id: "cart--shared", path, line: 4, endLine: 4 },
  ];
  const text = [
    'html`<p style="color:var(--orders-txt)" @click="handle">Choose</p>',
    "<script>doNotExecute()</script>`",
    "html`<p>${quantity}</p>`",
    "html`<p>${shared}</p>`",
  ].join("\n");
  const result = checkMarkup([{ path, format: "template", text }], {
    stories,
    contracts: [],
    tokens: ["--orders-text"],
  });
  assert.deepEqual(result.coverage, { complete: 0, partial: 1, skipped: 2 });
  const target = { book: "store", id: "cart--empty" };
  assert.deepEqual(
    result.unknown.map((row) => [row.line, row.story]),
    [
      [1, target],
      [2, target],
      [3, target],
      [4, undefined],
    ],
  );
  assert.equal(result.findings.length, 1);
  assert.deepEqual(result.findings[0].story, target);
  assert.deepEqual(result.findings[0].source, {
    line: 1,
    column: text.indexOf("--orders-txt") + 1,
  });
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

void test("matching ID sets cannot hide stale labels, duplicate CLI stories or misplaced service keys", (t) => {
  const dir = temporary(t);
  const write = (path, value) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify(value));
  };
  const id = "order--reset";
  const story = { id, name: "Reset" };
  const component = { id: "order", name: "Order" };
  const path = "./Cart.stories.tsx";
  const entry = { ...story, title: "Order", type: "story", importPath: path, tags: ["manifest"] };
  const index = () => write("index.json", { entries: { [id]: entry } });
  const service = (key) =>
    write("services/core/story-docs/order.json", {
      components: { order: { ...component, path, stories: { [key]: story } } },
    });
  const cli = (...stories) =>
    write("tools.json", {
      manifests: {
        componentManifest: { components: { order: { ...component, stories } } },
        docsManifest: { docs: {} },
      },
    });
  const audit = () => auditStorybook(dir, { toolsFile: join(dir, "tools.json") }).failures;
  write("manifests/components.json", {
    v: 1,
    components: {
      order: {
        ...component,
        stories: { $ref: "../services/core/story-docs/order.json#/components/order" },
      },
    },
  });
  index();
  service(id);
  cli(story);
  assert.deepEqual(audit(), []);
  cli(story, story);
  assert.deepEqual(audit(), [id + ": duplicate tools story"]);
  cli({ ...story, name: "Former" });
  assert.deepEqual(audit(), [id + ": tools story name differs from the build"]);
  cli(story);
  entry.name = "New";
  index();
  assert.deepEqual(audit(), [id + ": story name differs from the index"]);
  service("previous-key");
  assert.throws(audit, /mismatched story-docs key/);
});

void test("generated controls cannot substitute another declared tag or repeat an attribute", () => {
  const cart = { tagName: "order-cart", attributes: [{ name: "owner" }] };
  const field = { tagName: "order-field" };
  const manifest = { modules: [{ path: "shop.ts", declarations: [cart, field] }] };
  const primary = {
    id: "cart",
    name: "order-cart",
    customElementsManifest: { declaration: field },
  };
  assert.deepEqual(auditElements(manifest, manifest, [primary]).failures, [
    "cart: missing or stale element metadata in docgen",
  ]);
  primary.customElementsManifest.declaration = cart;
  assert.deepEqual(auditElements(manifest, manifest, [primary]).failures, []);
  cart.attributes.push({ name: "owner" });
  assert.deepEqual(auditElements(manifest, manifest, [primary]).failures, [
    "order-cart: unnamed or duplicate attributes",
  ]);
});
