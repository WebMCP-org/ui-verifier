import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHtml, tokenNames } from "../src/markup/html.ts";
import { importOxlint } from "../src/markup/oxlint.ts";
import { readManifests } from "../src/markup/manifest.ts";

const options = {
  subject: "invoice.html",
  contracts: [
    {
      tag: "acme-action",
      attributes: ["variant"],
      slots: ["icon"],
      cssProperties: [],
      events: ["acme-submit"],
      formOwner: false,
      inputs: [],
      exclusiveAttributes: [],
      requiredChildren: [],
    },
  ],
  tokens: ["--acme-text", "--acme-gap"],
};

void test("a consumer gets a location and correction for each unsupported declaration", () => {
  const findings = checkHtml(
    `<style>main { color: var(--acme-txt); }</style>
  <acme-action varant="primary">
    <span slot="icons"></span>
  </acme-action>`,
    options,
  ).filter((f) => f.outcome === "fail");
  assert.equal(findings.length, 3);
  for (const [needle, expected, line] of [
    ["--acme-txt", "--acme-text", 1],
    ["varant", "variant", 2],
    ["icons", "icon", 3],
  ]) {
    const issue = findings.find((f) => f.witness.name === needle);
    assert.ok(issue);
    assert.equal(issue.source.line, line);
    assert.equal(issue.witness.correction, expected);
    assert.ok(issue.summary.includes(expected));
  }
});

void test("syntax in strings and comments is inert, conditional and unavailable evidence stay visible", () => {
  assert.deepEqual(tokenNames(":root {--x:0;--a:var(--y); /* --false:0; */ }"), ["--a", "--x"]);
  const clean = checkHtml(
    `<style>div{content:'var(--missing)';gap:var(/*space*/ --acme-gap)}</style>
    <acme-action aria-label="Send" data-order="42" variant="solid" style="color:var(--acme-text)"><span slot="icon"></span></acme-action>`,
    options,
  );
  assert.ok(clean.every((f) => f.outcome === "pass"));
  const dynamic = checkHtml(
    '<acme-action :variant="choice">${text}</acme-action><script>throw new Error("ran")</script>',
    options,
  );
  assert.ok(dynamic.some((f) => f.outcome === "unknown"));
  assert.ok(!dynamic.some((f) => f.outcome === "pass" && f.ruleId === "HTML01"));
  const missing = checkHtml('<acme-action style="gap:var(--unknown)"></acme-action>', {
    subject: "bare.html",
  });
  assert.ok(missing.filter((f) => f.outcome === "unknown").length >= 2);
  const nested = checkHtml("<style>x { color: var(--local, var(--acme-typo)); }</style>", options);
  assert.equal(nested.find((f) => f.outcome === "fail").witness.name, "--acme-typo");
});

void test("Oxlint diagnostics retain their origin and position once, without echoing user content", () => {
  const d = {
    message: "Unreachable private text",
    code: "eslint(no-unreachable)",
    severity: "warning",
    filename: "src/file.ts",
    labels: [{ span: { line: 7, column: 9, offset: 150, length: 8 } }],
  };
  const result = importOxlint(JSON.stringify({ diagnostics: [d, d] }));
  assert.equal(result.length, 1);
  assert.equal(result[0].witness.origin, "oxlint");
  assert.equal(result[0].witness.code, d.code);
  assert.deepEqual(result[0].source, { line: 7, column: 9 });
  assert.ok(!JSON.stringify(result).includes("private text"));
});

void test("inherit only from the referenced package and fail closed on conflicting declarations", () => {
  const file = (name, declarations) =>
    JSON.stringify({ package: { name }, modules: [{ declarations }] });
  const base = file("@team/base", [{ name: "Map", attributes: [{ name: "latitude" }] }]);
  const different = file("@team/other", [{ name: "Map", attributes: [{ name: "private" }] }]);
  const leaf = file("@team/maps", [
    {
      name: "Tile",
      tagName: "acme-map",
      superclass: { name: "Map", package: "@team/base/map" },
      attributes: [{ name: "zoom" }],
    },
  ]);
  assert.deepEqual(readManifests([different, leaf, base])[0].attributes, ["latitude", "zoom"]);
  assert.throws(() => readManifests([leaf, leaf]), /Duplicate/);
});

void test("local CSS variables from the public manifest stay scoped to the documented host", () => {
  const contracts = readManifests([
    JSON.stringify({
      modules: [
        {
          declarations: [
            {
              name: "Progress",
              tagName: "acme-progress",
              cssProperties: [{ name: "--position" }],
            },
          ],
        },
      ],
    }),
  ]);
  const scan = (html) =>
    checkHtml(html, { ...options, contracts }).filter((f) => f.outcome === "fail");
  assert.deepEqual(
    scan(`<style>acme-progress#move { color: var(--position) }</style>
    <acme-progress style="width:var(--position)"></acme-progress>
    <style>.wrapper { acme-progress .timer { &::after {width:var(--position)} } }</style>`),
    [],
  );
  for (const selector of [
    "section",
    "acme-progress-other",
    ":not(acme-progress)",
    "acme-progress, section",
  ]) {
    const [missing] = scan(`<style>${selector} { width:var(--position) }</style>`);
    assert.equal(missing?.witness.name, "--position");
  }
});

void test("HTML markers in CSS declaration blocks are reported at their source position", () => {
  const scan = (style) =>
    checkHtml("<style>" + style + "</style>", options).filter((f) => f.outcome === "fail");
  assert.deepEqual(scan(`<!-- a {content:"<!--"; /* <!-- label --> */} -->`), []);
  const [broken] = scan("div {\n  <!-- Settings -->\n color: red; }");
  assert.equal(broken?.ruleId, "css-comment");
  assert.deepEqual(broken.source, { line: 2, column: 3 });
});

void test("declared fields keep attribute and property semantics during a markup repair", () => {
  const declarations = [
    {
      name: "Dialog",
      tagName: "acme-dialog",
      attributes: [
        { name: "light-dismiss", fieldName: "lightDismiss" },
        { name: "expanded", type: { text: "boolean | undefined" }, default: "false" },
        {
          name: "variant",
          type: { text: "Variant" },
          parsedType: { text: '"ghost" | "solid" | undefined' },
        },
        { name: "hint", type: { text: '"auto" | string' } },
        { name: "form", type: { text: "string" } },
        { name: "href" },
        { name: "type" },
      ],
      exclusiveAttributes: [{ name: "href", description: "type=submit" }],
      requiredChildren: [{ name: "acme-action" }],
      members: [
        { kind: "field", name: "form", attribute: "form", type: { text: "string" } },
        {
          kind: "field",
          name: "lightDismiss",
          attribute: "light-dismiss",
          type: { text: "boolean" },
          default: "true",
        },
        { kind: "field", name: "data", type: { text: "readonly Row[]" } },
        { kind: "field", name: "internal", privacy: "private" },
        { kind: "field", name: "state", readonly: true },
        { kind: "method", name: "show" },
      ],
    },
    { name: "Action", tagName: "acme-action" },
  ];
  const contracts = readManifests([JSON.stringify({ modules: [{ declarations }] })]);
  const dialog = contracts.find((entry) => entry.tag === "acme-dialog");
  assert(dialog.formOwner);
  assert(!dialog.inputs.some((input) => ["internal", "state", "show"].includes(input.property)));
  const check = (source) =>
    checkHtml(source, { ...options, contracts }).filter((f) => f.ruleId === "HTML01");
  const child = "<acme-action></acme-action>";
  const invalid = check(
    '<acme-dialog expanded="false" light-dismiss="false" variant="outline" hint="plain" href="private-url" type="submit" data="private-data"></acme-dialog>',
  );
  const failures = invalid.filter((f) => f.outcome === "fail");
  assert.equal(failures.length, 6);
  const fix = (name) => failures.find((f) => f.witness.name === name).expected;
  assert.equal(fix("expanded"), "Remove expanded");
  assert.equal(fix("light-dismiss"), "Set element.lightDismiss = false");
  assert.equal(fix("data"), "element.data = value");
  assert.equal(fix("type"), "Remove type");
  assert.equal(fix("acme-action"), child);
  assert.deepEqual(failures.find((f) => f.witness.kind === "choice").witness.allowed, [
    "ghost",
    "solid",
  ]);
  assert(failures.every((f) => f.source.column > 0));
  assert(!JSON.stringify(invalid).includes("private-"));
  const valid = check(
    '<acme-dialog aria-expanded="false" hint="unknown" variant="ghost" type="submit">' +
      child +
      "</acme-dialog>",
  );
  assert.deepEqual(
    valid.map((f) => f.outcome),
    ["pass"],
  );
  const dynamic = check(
    '<acme-dialog .data="${rows}" variant="${variant}">${children}</acme-dialog>',
  );
  assert(dynamic.length && dynamic.every((f) => f.outcome === "unknown"));
  declarations[0].exclusiveAttributes = [{ name: "href", description: "typo" }];
  assert.throws(
    () => readManifests([JSON.stringify({ modules: [{ declarations }] })]),
    /Unknown attribute/,
  );
});
