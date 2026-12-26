import { strict as assert } from "node:assert";
import test from "node:test";
import { layoutInventory } from "../src/health/layout.ts";
import { collectHealth } from "../src/health/report.ts";

const source = (path, text) => ({ path, text, owner: "shop" });
const theme = source("theme.css", ":root { --shop-collapse: 42rem }");
const policy = {
  scope: "Storefront",
  include: (f) => f.path !== "theme.css",
  trackFill: "--shop-track",
  breakpoint: { token: "--shop-collapse", value: "42rem", definitionPath: theme.path },
  lengths: [{ token: "--shop-space", lengths: ["8px", ".5rem"], severity: "violation" }],
  scriptSizes: new Map([[222, "--shop-panel"]]),
  spacing: (selector, property, token) =>
    selector.includes(".drawer") && property === "padding" && token === "--space-1"
      ? "--shop-pad"
      : undefined,
  fillHost: {
    attribute: "data-surface",
    recipe: "expand",
    className: (file) => (file.path.startsWith("cart.") ? "cart" : undefined),
  },
};

await test("scan membership and review instructions survive a clean or excluded namesake", () => {
  const sources = [
    source(
      "lit/menu.styles.ts",
      "const sheet = css`/* internal placement note */\n.menu { left: 0; top: 0 }\n.item { left: 0 }`",
    ),
    source("demo/menu.css", ".menu { right: 0 }"),
    source("app/menu.css", ".menu { inset-inline: 0 }"),
  ];
  const result = layoutInventory(sources, {
    include: ({ path }) => !path.startsWith("demo/"),
    physical(_source, _selector, _prop, comment) {
      if (comment === "internal placement note")
        return { severity: "review", message: "Check anchoring in both directions" };
    },
  });
  assert.deepEqual(result.paths, ["app/menu.css", "lit/menu.styles.ts"]);
  assert.equal(result.files, 2);
  assert.deepEqual(
    result.findings.map((f) => [f.line, f.severity, f.excerpt]),
    [
      [2, "review", "left"],
      [2, "review", "top"],
      [3, "violation", "left"],
    ],
  );
  assert.equal(result.findings[0].message, "Check anchoring in both directions");
  assert.doesNotMatch(JSON.stringify(result), /internal placement note/);
});

await test("a consumer supplies its own CSS vocabulary, source scope and breakpoint", () => {
  const lines = [
    'import {css} from "lit";',
    "export const rules=css`",
    ".drawer {",
    "  padding: var(--space-1);",
    "  grid-template-rows: repeat(2, MINMAX(0, 1FR) 1fr);",
    "  margin: .50REM;",
    '  content: "100vw 8px minmax(0, 1fr)";',
    "}",
    "@container shop (inline-size <= 42rem) { .x { gap: 108px } }",
    "`;",
  ];
  const file = source("checkout.styles.ts", lines.join("\n"));
  const data = collectHealth({
    books: ["shop"],
    files: [theme, file],
    storyBook: () => undefined,
    styles: {
      tokenPrefix: "--shop-",
      recipePrefix: "--theme-",
      role: (f) => (f === theme ? "tokens" : "component"),
    },
    layout: policy,
  });
  assert.equal(data.layout.files, 1);
  assert.deepEqual(data.layout.paths, [file.path]);
  assert.equal(data.layout.scope, "Storefront");
  assert.deepEqual(
    data.layout.findings.map((x) => [x.rule, x.line]),
    [
      ["spacing-as-plane", 4],
      ["bare-1fr", 5],
      ["track-fill", 5],
      ["layout-literal", 6],
    ],
  );
  assert.match(data.layout.findings[2].message, /--shop-track/);
  assert.match(data.layout.findings[3].message, /--shop-space/);
  assert.doesNotMatch(JSON.stringify(data.layout), /sigvelo/i);
  const missing = layoutInventory([file], policy);
  assert.deepEqual(
    missing.findings.filter((x) => x.rule === "break-compact-lockstep").map((x) => x.file),
    [file.path, theme.path],
  );
});

await test("quoted recipe names and custom-property fragments cannot hide an owner gap", () => {
  const css = source("cart.css", ".cart{inline-size:100%;block-size:100%}");
  const owner = source(
    "cart.tsx",
    [
      "const sample = 'data-surface=\"expand\"';",
      "const userSize = 222;",
      'const button = <div data-surface="expandable" style={{ width: "var(--w)", zIndex: 222 }} />;',
    ].join("\n"),
  );
  const result = layoutInventory([theme, css, owner], policy);
  assert.deepEqual(
    result.findings.map((f) => f.rule),
    ["fill-host-candidate", "js-layout-px"],
  );
  const clean = source(
    "cart.tsx",
    '// --shop-panel\nconst panelSize = 222;\nconst cart = <main data-surface={"paper expand"} />;',
  );
  assert.deepEqual(layoutInventory([theme, css, clean], policy).findings, []);
});

await test("layout checks work without a token library and reject ambiguous or invalid dimensions", () => {
  const file = source("entry.css", ".x {left: 0; width: 100vw}");
  assert.deepEqual(
    layoutInventory([file]).findings.map((x) => x.rule),
    ["physical-inset", "physical-size", "viewport-100vw"],
  );
  assert.throws(
    () => layoutInventory([], { breakpoint: { token: "--size", value: "48" } }),
    /CSS dimension/,
  );
  assert.throws(
    () =>
      layoutInventory([], {
        lengths: [...policy.lengths, { token: "--other", lengths: [".50rem"], severity: "review" }],
      }),
    /Ambiguous layout dimension/,
  );
});

await test("equal dimensions can name distinct layout roles on disjoint properties", () => {
  const rail = {
    token: "--rail",
    lengths: ["16rem"],
    severity: "review",
    properties: ["inline-size", "grid-template-columns"],
  };
  const height = {
    token: "--preview",
    lengths: ["16.0REM"],
    severity: "violation",
    properties: ["max-block-size"],
  };
  const file = source(
    "frame.css",
    `
    .row { grid-template-columns: minmax(16rem, 1fr) auto }
    .rail { INLINE-SIZE: 16rem }
    .preview { max-block-size: 16rem }
    .list { min-block-size: 16rem; padding:16rem }
  `,
  );
  for (const lengths of [
    [rail, height],
    [height, rail],
  ]) {
    const hits = layoutInventory([file], { lengths }).findings.filter(
      (f) => f.rule === "layout-literal",
    );
    assert.deepEqual(
      hits.map(({ line, message, severity }) => [line, message.match(/--\w+/)?.[0], severity]),
      [
        [2, "--rail", "review"],
        [3, "--rail", "review"],
        [4, "--preview", "violation"],
      ],
    );
  }
  for (const properties of [undefined, ["inline-size", "max-block-size"]]) {
    assert.throws(
      () => layoutInventory([], { lengths: [rail, { ...height, properties }] }),
      /Ambiguous layout dimension/,
    );
  }
  for (const properties of [[], ["inline-szie"]]) {
    assert.throws(
      () => layoutInventory([], { lengths: [{ ...height, properties }] }),
      /Expected layout properties/,
    );
  }
});

await test("literal JSX frames use the same track and viewport checks as stylesheets", () => {
  const file = source(
    "Cart.tsx",
    [
      'const frame = { width: "min(21rem,calc(100vw - 2rem))" } as const;',
      'const sample = { width: "100vw" };',
      'const text = "minmax(0,1fr)";',
      "const first = <form style={frame}/>;",
      "const second = <form style={frame}/>;",
      "const grid = <div style={{",
      '  gridTemplateRows: "auto repeat(2, minmax(0,1fr))",',
      '  blockSize: "100%",',
      "}}/>;",
      'const safe = <div style={{ gridTemplateColumns: "var(--shop-track)", color:"red" }} />;',
      'const demo = <div style={{ width: "1100vw" }} />;',
    ].join("\n"),
  );
  const rows = layoutInventory([file, theme], policy).findings;
  assert.deepEqual(
    rows.filter((f) => f.severity === "violation").map((f) => [f.line, f.rule]),
    [
      [1, "viewport-100vw"],
      [7, "track-fill"],
    ],
  );
  assert.match(rows.find((f) => f.rule === "track-fill").message, /--shop-track/);
  assert.deepEqual(
    rows.filter((f) => f.rule === "inline-layout").map((f) => f.line),
    [1, 6, 11],
  );
});

await test("the same length on separate grid tracks points at each source line", () => {
  const css = [
    ".cart {",
    "  grid-template-columns:",
    "    var(--list, minmax(8px, 19rem))",
    "    var(--shop-track)",
    "    minmax(8px, 0.8fr);",
    "}",
  ].join("\r\n");
  const { findings } = layoutInventory([theme, source("split.css", css)], policy);
  assert.deepEqual(
    findings.map(({ rule, line }) => [rule, line]),
    [
      ["layout-literal", 3],
      ["layout-literal", 5],
    ],
  );
});
