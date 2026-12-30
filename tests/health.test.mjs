import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { styleInventory as styles } from "../src/health/styles.ts";
import { storyInventory as stories } from "../src/health/inventory.ts";
import { browserCoverage, componentResults, suiteTimings } from "../src/health/behavior.ts";
import { sameViewport } from "../src/health/scorecard.ts";
import { readEvidence } from "../src/health/evidence.ts";
import { collectHealth, sourceRevision } from "../src/health/report.ts";
import { hasCollections } from "../src/dashboard/snapshot.ts";
import { readHealthRevision, updateHealthBuilds } from "../src/health/builds.ts";

const plan = {
  engines: { chromium: "Chromium", firefox: "Firefox", webkit: "WebKit" },
  suites: {
    forms: "Forms",
    threads: "Messages",
    charts: "Charts",
    health: "Dashboard",
    layout: "Responsive",
  },
};
const books = ["react", "web"];
const evidence = (folder) =>
  readEvidence(folder, {
    books,
    plan,
    runs: ["platform.json", "chromium.json", "cross-browser.json"],
  });
function file(owner, path, text) {
  return { owner, path: "packages/" + owner + "/src/" + path, text };
}
const storyInventory = (files) => stories(files, (f) => (f.owner === "cart" ? "react" : "web"));
const theme = {
  tokenPrefix: "--order-",
  recipePrefix: "--order-recipe-",
  role: (file) =>
    file.owner === "tokens"
      ? file.path.endsWith("color-presets.css")
        ? "overrides"
        : "tokens"
      : "component",
};
const styleInventory = (files) => styles(files, theme);
void test("CSS health follows aliases and scopes, retaining the source of literal and repeated declarations", () => {
  const base = file(
    "tokens",
    "theme.css",
    `:root {
    --order-canvas: var(--order-light);
    --order-light: white;
    --order-dark: black;
    --order-unobserved: 1px;
  }`,
  );
  const overrides = file(
    "tokens",
    "color-presets.css",
    "[data-theme=dark]{--order-canvas:var(--order-dark)}",
  );
  const rule = "color:var(--order-canvas); gap:0px; padding:.5rem; transition-duration:0s;";
  const react = file(
    "cart",
    "first.css",
    ".base {--shared:1; --local:0; --order-recipe-gap:0;--order-canvas:transparent}\n.content{" +
      rule +
      "}\n.inverted{--local:1}",
  );
  const lit = (path, extra = "") =>
    file(
      "elements",
      path + ".styles.ts",
      "import {css} from 'lit';\nconst styles=css `\n:host{--local: 1;" +
        extra +
        "}\n.content{" +
        rule +
        "}`",
    );
  const data = styleInventory([
    base,
    overrides,
    react,
    lit("a", "opacity:var(--shared);color:var(--local)"),
    lit("b"),
  ]);
  assert.deepEqual(
    data.tokens.filter((t) => !t.reachable).map((t) => t.name),
    ["--order-unobserved"],
  );
  assert.deepEqual(data.tokens.find((t) => t.name === "--order-dark").aliasSources, [
    { name: "--order-canvas", path: overrides.path, line: 1, reachable: true },
  ]);
  assert.deepEqual(data.sharedProperties, ["--shared"]);
  assert.deepEqual(data.recipeProperties, ["--order-recipe-gap"]);
  assert.deepEqual(
    data.files.flatMap((f) => f.custom.map((d) => d.name)),
    ["--local", "--local", "--local"],
  );
  assert.equal(data.packages.find((p) => p.owner === "cart").overrides, 1);
  assert.equal(data.packages.find((p) => p.owner === "elements").repeated, 8);
  assert.deepEqual(
    data.repeated[0].hits.map((h) => h.line),
    [2, 4, 4],
  );
  assert.deepEqual(
    data.literals.map((v) => v.value),
    ["padding: .5rem"],
  );
  assert.throws(
    () =>
      styleInventory([file("elements", "bad.ts", "const style = css`div { color: ${value} }`;")]),
    /dynamic CSS/,
  );
});

void test("CSS health reads var functions and follows private aliases without publishing them", () => {
  const palette = file(
    "tokens",
    "colors.css",
    `
    :root {
      --order-text: black;
      --order-unused: red;
      --order-fg: var(--internal);
      --internal: var(--order-text);
      --order-文字: green;
      --order-space: 8px;
      --order-border: silver;
    }
  `,
  );
  const component = file(
    "cart",
    "card.css",
    String.raw`
    .card {
      content: "var(--order-unused)";
      color: VAR(/* foreground */ --order-fg, var(--order-文字));
      padding: var(--order-\73 pace);
      border: var(--order-border) 1px solid;
    }
  `,
  );
  const { tokens } = styleInventory([palette, component]);
  assert.deepEqual(Object.fromEntries(tokens.map((t) => [t.name, [t.uses, t.reachable]])), {
    "--order-text": [0, true],
    "--order-unused": [0, false],
    "--order-fg": [1, true],
    "--order-文字": [1, true],
    "--order-space": [1, true],
    "--order-border": [1, true],
  });
});

void test("unobserved chains retain private references and cycles without inflating component use", () => {
  const palette = file(
    "tokens",
    "theme.css",
    `:root {
  --order-muted: #777;
  --order-quiet: var(--private);
  --private: var(--order-muted, var(--order-muted));
  --order-cycle: var(--other);
  --other: var(--order-cycle);
  --order-caption: var(--order-quiet);
  }`,
  );
  const themeOverride = file("tokens", "color-presets.css", ".dark{--private:var(--order-muted)}");
  const data = collectHealth({
    files: [palette, themeOverride],
    books: ["shop"],
    styles: theme,
    storyBook: () => undefined,
  });
  const [muted, quiet, cycle, caption] = data.styles.tokens;
  assert.ok(data.styles.tokens.every((t) => !t.reachable && !t.uses && !t.files));
  assert.deepEqual(muted.aliasSources, [
    { name: "--private", line: 4, path: palette.path, reachable: false },
  ]);
  assert.deepEqual(
    quiet.aliasSources.map((s) => s.name),
    ["--order-caption"],
  );
  assert.equal(cycle.aliasSources[0].name, "--other");
  assert.deepEqual(caption.aliasSources, []);
  const saved = JSON.parse(JSON.stringify(data));
  assert.ok(hasCollections(saved));
  assert.equal(hasCollections({ ...saved, schemaVersion: 1 }), false);
  const token = saved.styles.tokens[0];
  token.aliasSources[0].reachable = true;
  assert.equal(hasCollections(saved), false);
  token.aliasSources[0].reachable = false;
  token.aliasSources[0].line = "4";
  assert.equal(hasCollections(saved), false);
  delete token.aliasSources;
  assert.equal(hasCollections(saved), false);
});

void test("component code supplies static token references without inflating declaration counts", () => {
  const palette = file(
    "tokens",
    "theme.css",
    `:root {
    --order-color: var(--order-base);
    --order-base: red;
    --order-speed: 1s;
    --order-slow: 2s;
    --order-border: black;
    --order-none: white;
  }`,
  );
  const card = file(
    "cart",
    "Card.tsx",
    [
      '// Example: "var(--order-none)"',
      'type Example = "var(--order-none)";',
      'const name = "--order-none";',
      'element.style.setProperty("--order-none", "var(--order-color)");',
      'const props = {"var(--order-none)": "color-mix(in srgb, var(--order-color) 50%, var(--order-border))"};',
      'const card = <div style={{color: "var(--order-color)"}} />;',
      'const speed = readTime("--order-none", (fast ? "--order-speed" : "--order-slow") as string);',
      "const value = getComputedStyle(card).getPropertyValue(`--order-border`);",
      "const sheet = css`a { color: var(--order-color) }`;",
    ].join("\n"),
  );
  const other = file("cart", "panel.js", "const color = `var(--order-color)`;");
  const example = file("cart", "example.ts", 'const text = "var(--order-none)";');
  const data = styles([card, other, example, palette], {
    ...theme,
    tokenReaders: new Map([["readTime", 1]]),
    role: (f) => (f === example ? undefined : theme.role(f)),
  });
  assert.deepEqual(Object.fromEntries(data.tokens.map((t) => [t.name, [t.uses, t.reachable]])), {
    "--order-color": [5, true],
    "--order-base": [0, true],
    "--order-speed": [1, true],
    "--order-slow": [1, true],
    "--order-border": [2, true],
    "--order-none": [0, false],
  });
  assert.deepEqual(data.tokens[0].paths, [card.path, other.path]);
  assert.deepEqual(
    data.files.map((f) => [f.path, f.declarations, f.direct]),
    [[card.path, 1, 1]],
  );
});

void test("story ownership follows static component declarations across aliases and factory stories", () => {
  const inventory = (setup, component) => {
    const source = file(
      "cart",
      "MisleadingName.stories.tsx",
      setup +
        ' const meta={title:"Demos/Example",' +
        component +
        "}; export default meta; export const Example={};",
    );
    const result = storyInventory([source]);
    assert.equal(result.stories.length, 1);
    return result.stories[0].component;
  };
  const setup = 'import { Icon as Mark } from "./glyphs"; const glyph = Mark;';
  assert.deepEqual(inventory(setup, "component: glyph"), {
    kind: "import",
    module: "./glyphs",
    name: "Icon",
  });
  assert.deepEqual(inventory('import Action from "./action";', "component: Action"), {
    kind: "import",
    module: "./action",
    name: "default",
  });
  assert.deepEqual(inventory("", 'component: "order-quantity"'), {
    kind: "literal",
    name: "order-quantity",
  });
  assert.equal(inventory(setup, "component: choose(Mark)"), undefined);
  assert.equal(inventory(setup, "component: Mark, ...dynamic"), undefined);
  assert.equal(inventory(setup, "component: Mark, [key]: Other"), undefined);
  assert.equal(inventory('import type { Icon } from "./glyphs";', "component: Icon"), undefined);
  assert.equal(inventory('import { type Icon } from "./glyphs";', "component: Icon"), undefined);
  assert.equal(inventory("const Local = () => <div />;", "component: Local"), undefined);
  const factory = file(
    "cart",
    "Customer.stories.tsx",
    `
    import * as Fields from "./fields";
    const defaults = {component: Fields.input};
    const meta = preview.meta({ ...defaults, title: "Customer" });
    export const Text = meta.story({});
  `,
  );
  assert.deepEqual(storyInventory([factory]).stories[0].component, {
    kind: "import",
    module: "./fields",
    name: "input",
  });
});

void test("factory variants inherit a local story’s play steps without unwrapping unrelated input fields", () => {
  const fixture = file(
    "cart",
    "Form.stories.tsx",
    `
    import * as Fields from "./fields";
    const meta = preview.meta({ title: "Forms", component: Fields.input });
    export const Editable = meta.story({ play: async () => { expect(true) } });
    const alias = Editable;
    export const Narrow = meta.story({ ...alias.input, name: "Phone" });
    export const Preview = meta.story({ ...Narrow.input, play: undefined });
    export const Wide = meta.story({ ...Narrow.input, name: "Tablet" });
    const other = { play: async () => {}, input: { name: "Empty" } };
    export const Empty = meta.story({ ...other.input });
  `,
  );
  const result = storyInventory([fixture]);
  assert.deepEqual(
    result.stories.map((s) => [s.name, s.play, s.assertion]),
    [
      ["Editable", true, true],
      ["Phone", true, true],
      ["Phone", false, false],
      ["Tablet", true, true],
      ["Empty", false, false],
    ],
  );
  assert.deepEqual(result.stories[0].component, {
    kind: "import",
    module: "./fields",
    name: "input",
  });
});

void test("CSF groupings preserve args, local inheritance, IDs and deliberate play overrides", () => {
  const source = file(
    "cart",
    "stories/Action.stories.tsx",
    `
    const meta={title:"Forms/Action",play:async()=>{}} satisfies Meta;
    export default meta;
    export const Basic={name:"Default",args:{size:"sm"}};
    export const Same={name:"Example",args:{size:"sm"}};
    export const Large={args:{size:"lg"}};
    export const OnlyRender={...Basic,play:undefined};
    export const Overridden={...OnlyRender,play:async()=>{}};
  `,
  );
  const result = storyInventory([source]);
  assert.deepEqual(result.duplicates, [["react/forms-action--basic", "react/forms-action--same"]]);
  assert.deepEqual(
    result.stories.map((s) => s.play),
    [true, true, true, false, true],
  );
  assert.deepEqual(result.unsupported, []);
  assert.equal(storyInventory([source, source]).unsupported.length, 5);
});

void test("a visual match needs both widths in one book and build, with successful captures", () => {
  function sample(width, digests) {
    return {
      kind: "web",
      theme: width < 400 ? "dark" : "light",
      width,
      height: 800,
      revision: "one",
      browser: "Chromium 150",
      views: digests.map((digest, i) => ({
        id: "story-" + i,
        stage: i === 5 ? "unavailable" : "rendered",
        digest: digest?.repeat(64),
      })),
    };
  }
  const a = sample(320, ["a", "a", "a", "a", "a", "a"]);
  const b = sample(1280, ["b", "b", "c", null, "unavailable", "b"]);
  assert.deepEqual(sameViewport([a, b]), {
    compared: 3,
    groups: [{ stories: ["web/story-0", "web/story-1"], accessibility: "unavailable" }],
  });
  for (const run of [a, b]) for (const view of run.views) view.tree = "a".repeat(64);
  assert.equal(sameViewport([a, b]).groups[0].accessibility, "same");
  b.views[0].tree = "f".repeat(64);
  assert.equal(sameViewport([a, b]).groups[0].accessibility, "different");
  for (const other of [
    { browser: "Chromium 151" },
    { browser: undefined },
    { width: 320 },
    { kind: "react" },
    { revision: "two" },
  ]) {
    assert.deepEqual(sameViewport([a, { ...b, ...other }]), { compared: 0, groups: [] });
  }
});

void test("absent evidence stays absent and a new engine error supersedes an earlier pass", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "health-fixture-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  assert.deepEqual(evidence(dir).samples, []);
  const write = (name, day, outcome) =>
    writeFileSync(
      join(dir, name + ".json"),
      JSON.stringify({
        schemaVersion: 1,
        started: new Date(day * 86400000).toISOString(),
        versions: { chromium: "1" },
        engines: ["chromium"],
        selected: ["forms"],
        results: [
          {
            browser: "chromium",
            suite: "forms",
            outcome,
            observed: "transcript",
            reason: "local reason\nstack trace",
          },
        ],
      }),
    );
  write("platform", 1, "pass");
  write("chromium", 2, "error");
  writeFileSync(join(dir, "current-scorecard.json"), "{");
  const summary = evidence(dir);
  assert.equal(summary.problems.length, 1);
  assert.equal(summary.platform.length, 1);
  assert.equal(summary.platform[0].checks[0].outcome, "error");
  assert.doesNotMatch(JSON.stringify(summary), /transcript|stack trace/);
});

void test("an interrupted run cannot inherit a green comparison for a browser it did not reach", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "incomplete-platform-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const checks = ["chromium", "firefox"].map((browser) => ({
    browser,
    suite: "forms",
    outcome: "pass",
    label: "Saves the draft",
  }));
  const write = (name, day, results, timings) =>
    writeFileSync(
      join(dir, name + ".json"),
      JSON.stringify({
        schemaVersion: 1,
        started: new Date(day * 86400000).toISOString(),
        engines: ["chromium", "firefox"],
        selected: ["forms"],
        versions: { chromium: "1", firefox: "2" },
        timings,
        results,
      }),
    );
  const timing = (browser, durationMs) => ({ browser, suite: "forms", durationMs });
  write("platform", 1, checks, [timing("chromium", 25), timing("firefox", 40)]);
  write("cross-browser", 2, checks.slice(0, 1), [timing("chromium", 0)]);
  const summary = evidence(dir);
  assert.equal(summary.platform.find((r) => r.browser === "chromium").checks[0].outcome, "pass");
  const missed = summary.platform.find((r) => r.browser === "firefox");
  assert.equal(missed.checks[0].outcome, "unknown");
  assert.equal(missed.durationMs, undefined);
  assert.equal(summary.platform.find((r) => r.browser === "chromium").durationMs, 0);
  assert.match(missed.checks[0].reason, /finish/);
  write("cross-browser", 3, []);
  assert.deepEqual(
    evidence(dir).platform.map((r) => r.checks[0].outcome),
    ["unknown", "unknown"],
  );
  const failure = [{ ...checks[0], outcome: "fail" }];
  const duplicate = timing("chromium", 20);
  for (const bad of [
    [duplicate, duplicate],
    [timing("chromium", -1)],
    [timing("firefox", 3)],
    {},
  ]) {
    write("cross-browser", 4, failure, bad);
    const current = evidence(dir);
    assert.equal(current.problems.length, 1);
    const latest = current.platform.find((r) => r.browser === "chromium");
    assert.equal(latest.checks[0].outcome, "fail");
    assert.equal(latest.durationMs, undefined);
  }
  write("cross-browser", 4, [{ ...checks[0], suite: "not-requested" }]);
  assert.equal(evidence(dir).problems.length, 1);
});

void test("the dashboard keeps stale successes, failed suites and absent engines separate", () => {
  const revisions = { react: "new", web: "new" };
  const run = {
    browser: "chromium",
    started: "",
    version: "149",
    revisions,
    checks: [{ outcome: "pass" }],
  };
  const coverage = browserCoverage(
    [
      { ...run, suite: "threads", durationMs: 0 },
      { ...run, suite: "forms", durationMs: 1500, revisions: { react: "new", web: "old" } },
      { ...run, suite: "charts", durationMs: 205, checks: [{ outcome: "fail" }] },
      { ...run, suite: "health", checks: [{ outcome: "unknown" }] },
      { ...run, suite: "layout", browser: "firefox", checks: [{ outcome: "error" }] },
    ],
    "new",
    books,
    plan,
  );
  const [chromium, firefox, webkit] = coverage.totals;
  assert.deepEqual(
    suiteTimings(coverage).map((r) => [r.suite, r.state, r.durationMs]),
    [
      ["charts", "Failed", 205],
      ["threads", "Passed", 0],
    ],
  );
  assert.equal(coverage.passed, 1);
  assert.equal(chromium.passed, 1);
  assert.equal(chromium.failed, 1);
  assert.equal(firefox.failed, 1);
  assert.equal(webkit.open, coverage.suites.length);
  assert.deepEqual(
    coverage.suites.find((s) => s.suite === "forms").results.map((r) => r.state),
    ["Older", "Missing", "Missing"],
  );
});

void test("component results keep namesakes, authored steps and browser checks separate", () => {
  const stories = ["react", "web"].map((book) => ({
    book,
    id: "button--basic",
    title: "Controls/Button",
    play: true,
  }));
  stories.push({ book: "react", id: "icon-button--default", title: "Icons/Button", play: false });
  const check = { renderer: "react", storyId: "button--basic", outcome: "pass" };
  const run = {
    browser: "chromium",
    suite: "threads",
    version: "149",
    revisions: { react: "new", web: "new" },
    checks: [check, { ...check, renderer: "web", outcome: "fail" }, { outcome: "pass" }],
  };
  const platform = [
    run,
    { ...run, suite: "forms", revisions: { react: "new", web: "old" } },
    { ...run, suite: "charts", version: undefined, checks: [check] },
    {
      ...run,
      suite: "health",
      checks: [{ ...check, outcome: "error", storyId: "icon-button--default" }],
    },
  ];
  const groups = componentResults({
    revision: "new",
    inventory: { stories },
    verification: { platform },
    behavior: browserCoverage(platform, "new", books, plan),
  });
  assert.deepEqual(
    groups.map(({ id, played, passed, failed, pending }) => [id, played, passed, failed, pending]),
    [
      ["react/Controls/Button", 1, 1, 0, 1],
      ["web/Controls/Button", 1, 0, 1, 0],
      ["react/Icons/Button", 0, 0, 1, 0],
    ],
  );
  assert.equal(groups[0].rows[0].story, stories[0]);
  assert.equal(groups[0].rows[0].checks[0], check);
});

void test("generated controls respect project defaults, story filters and explicit overrides", () => {
  const files = [
    file(
      "elements",
      "button.stories.ts",
      `
    export default {title:"UI/Button",component:"shop-button",
      argTypes:{size:{control:"select"}, hidden:{table:{disable:true}},label:{description:"Text"}},
      parameters:{controls:{exclude:["private"]}}};
    export const Fixed={render:()=>html("demo")};
    export const Active={parameters:{controls:{disable:false}},
      argTypes:{icon:{control:false},color:{control:"color"}}};
    export const Limited={parameters:{controls:{disable:false,include:["label","hidden","private"]}}};
  `,
    ),
  ];
  const data = collectHealth({
    books: ["shop"],
    files,
    storyBook: () => "shop",
    styles: theme,
    controlSource: ({ book, component }) => {
      assert.equal(book, "shop");
      assert.deepEqual(component, { kind: "literal", name: "shop-button" });
      return { disabled: true, names: ["label", "icon", "private", "hidden", "size"] };
    },
  });
  assert.deepEqual(
    data.inventory.stories.map((s) => s.controls),
    [
      undefined,
      { names: ["color", "label", "size"], generated: ["label"], render: "default" },
      { names: ["label"], generated: ["label"], render: "default" },
    ],
  );
});

void test("Story Controls count explicit controls after overrides and separate fixed renderers from direct checks", () => {
  const result = storyInventory([
    file(
      "elements",
      "widgets.stories.ts",
      `
    const meta={title:"Widgets/Counter",argTypes:{state:{control:"select"},count:{control:{type:"range"}},help:{description:"More info"},secret:{control:false}}};
    export default meta;
    export const Plain={};
    export const Fixed={render:()=>html("example"),play:async(ctx)=>setup(ctx)};
    export const Dynamic={render:({count})=>html(count),argTypes:{state:{table:{disable:true}}},play:({canvas})=>expect(canvas).toBeVisible()};
    export const NoPanel={...Fixed,parameters:{controls:{disable:true}}};
    export const Partial={...Fixed,argTypes:{state:{control:false}},play:()=>{ if(!ready()) throw new Error("wait") }};
    export const Hook={render:()=>{const [args]=useArgs(); return html(args.count)}};
    export const Alias={...Fixed,argTypes:Partial.argTypes,parameters:{controls:{exclude:["count"]}}};
  `,
    ),
  ]);
  assert.deepEqual(
    result.stories.map((s) => s.controls?.names),
    [
      ["count", "state"],
      ["count", "state"],
      ["count"],
      undefined,
      ["count"],
      ["count", "state"],
      undefined,
    ],
  );
  assert.deepEqual(
    result.stories.map((s) => s.controls?.render),
    ["default", "fixed", "args", undefined, "fixed", "hook", undefined],
  );
  assert.deepEqual(
    result.stories.filter((s) => s.assertion).map((s) => s.name),
    ["Dynamic", "Partial"],
  );
});

void test("typed stories keep their factory, controls and inherited interactions", () => {
  const sample = file(
    "cart",
    "Meter.stories.tsx",
    `
    const meta = preview.type<{args: {value: number}}>().meta({ title: "Meter" });
    export const Default = meta.story();
    export const Custom = meta.type<{args: {count: number}}>().story({
      argTypes: {count: {control: "number"}}, play: async () => { expect(true) }
    });
    export const Narrow = meta.story({ ...Custom.input, name: "Phone" });
    export const Other = unrelated.type<number>().story({});
    export const Helper = meta.build().story({});
    export const Dynamic = meta.type(config).story({});
  `,
  );
  const inventory = storyInventory([sample]);
  assert.deepEqual(inventory.unsupported, []);
  assert.deepEqual(
    inventory.stories.map(({ id, name, play, assertion, controls }) => [
      id,
      name,
      play,
      assertion,
      controls?.names,
    ]),
    [
      ["meter--default", "Default", false, false, undefined],
      ["meter--custom", "Custom", true, true, ["count"]],
      ["meter--narrow", "Phone", true, true, ["count"]],
    ],
  );
});

void test("factory stories use meta defaults, explicit IDs and spread input, ignoring helper exports", () => {
  const storyFile = file(
    "cart",
    "Order.stories.tsx",
    [
      'const meta=preview.meta({title:"Shop/Order",id:"basket",play:async()=>{expect(true)}});',
      'export const helper = { text: "hello" };',
      'export const OrderID = meta.story({name:"Use code",args:{state:"active"}});',
      'export const Again = meta.story({name:"Repeat",args:{state:"active"}});',
      "export const WithoutCheck = meta.story({...OrderID.input,play:undefined});",
      "export const Empty = meta.story();",
      "export const AlsoEmpty = meta.story({});",
    ].join("\n"),
  );
  const inventory = storyInventory([storyFile]);
  assert.deepEqual(
    inventory.stories.map((s) => [s.id, s.play, s.assertion]),
    [
      ["basket--order-id", true, true],
      ["basket--again", true, true],
      ["basket--without-check", false, false],
      ["basket--empty", true, true],
      ["basket--also-empty", true, true],
    ],
  );
  assert.deepEqual(inventory.duplicates, [
    ["react/basket--order-id", "react/basket--again"],
    ["react/basket--empty", "react/basket--also-empty"],
  ]);
});
void test("only complete Storybook results for this revision attach to a unique story in its own book", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "story-shards-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const files = books.map((book) =>
    file(
      book,
      "Cart.stories.ts",
      'export default { title:"Cart" }; export const Save={}; export const Remove={};',
    ),
  );
  const read = (...parts) =>
    collectHealth({
      files,
      books,
      revision: "current",
      styles: theme,
      storyBook: (f) => f.owner,
      evidence: {
        folder,
        storyTests: parts.map((part, index) => {
          const path = index + ".json";
          writeFileSync(join(folder, path), JSON.stringify(part));
          return path;
        }),
      },
    });
  const first = {
    schemaVersion: 1,
    book: "react",
    revision: "current",
    shard: { index: 1, count: 2 },
    incomplete: false,
    unlinked: 0,
    tests: [{ id: "cart--save", state: "passed", durationMs: 283, retries: 1, log: "private" }],
  };
  const second = {
    ...first,
    shard: { index: 2, count: 2 },
    tests: [
      { id: "cart--remove", state: "skipped", durationMs: 0, retries: 0 },
      { id: "private--not-in-this-book", state: "passed", durationMs: 10, retries: 0 },
    ],
  };
  const result = read(second, first);
  assert.ok(hasCollections(result));
  assert.equal(result.storyRuns[0].unlinked, 1);
  assert.equal(result.behavior.checked, 0);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  const [react, web] = componentResults(result);
  assert.deepEqual(react.rows[0].test, {
    id: "cart--save",
    state: "passed",
    durationMs: 283,
    retries: 1,
  });
  assert.equal(react.rows[1].test.state, "skipped");
  assert.equal(web.rows[0].test, undefined);
  assert.equal(react.played, 0);
  assert.equal(react.passed, 0);
  assert.equal(hasCollections({ ...result, revision: "changed" }), false);

  for (const parts of [
    [first],
    [first, first],
    [first, second, { ...first, revision: "older" }],
    [first, { ...second, revision: "older" }],
    [first, { ...second, incomplete: true }],
    [first, { ...second, tests: first.tests }],
    [first, { ...second, shard: { index: 2, count: 3 } }],
    [first, { ...second, tests: [{ ...second.tests[0], durationMs: -1 }] }],
  ]) {
    const invalid = read(...parts);
    assert.equal(invalid.storyRuns, undefined);
    assert.equal(invalid.verification.problems.length, 1);
    assert.equal(componentResults(invalid)[0].rows[0].test, undefined);
  }
});

void test("a custom book is independent of the working directory and records all inputs", () => {
  const source = file(
    "cart",
    "Order.stories.tsx",
    'export default {title:"Orders"}; export const Example={};',
  );
  const css = file("tokens", "theme.css", ":root{--order-text:#000;--app-text:red;}");
  const files = [source, css];
  const options = {
    books: ["shop"],
    files,
    storyBook: (file) => (file === source ? "shop" : undefined),
    styles: theme,
  };
  const result = collectHealth(options);
  assert.equal(result.inventory.stories[0].book, "shop");
  assert.deepEqual(
    result.styles.tokens.map((t) => t.name),
    ["--order-text"],
  );
  assert.equal(result.revision, sourceRevision([css, source]));
  assert.notEqual(
    result.revision,
    sourceRevision(files, [{ path: "tests/forms.ts", text: "changed" }]),
  );
  assert.equal(result.behavior.checked, 0);
  assert.deepEqual(result.verification.samples, []);
  assert.throws(() => collectHealth({ ...options, books: ["catalog"] }), /Unknown Storybook/);
  assert.throws(() => collectHealth({ ...options, books: ["shop", "shop"] }), /distinct/);
});

void test("refreshing two static sites never attaches results to a stale or incomplete preview", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "health-release-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const dirs = { cart: join(folder, "cart"), shop: join(folder, "shop") };
  const files = Object.keys(dirs).map((owner) =>
    file(owner, "Action.stories.ts", 'export default { title: "Order" }; export const Save={};'),
  );
  const data = collectHealth({
    files,
    books: Object.keys(dirs),
    styles: theme,
    storyBook: (file) => file.owner,
  });
  const write = (dir, name, data) => writeFileSync(join(dir, name + ".json"), JSON.stringify(data));
  const load = (dir) => JSON.parse(readFileSync(join(dir, "health.json"), "utf8"));
  const index = { entries: { "order--save": { id: "order--save", type: "story" } } };
  const valid = { schemaVersion: data.schemaVersion, revision: data.revision };
  for (const dir of Object.values(dirs)) {
    mkdirSync(dir);
    write(dir, "index", index);
    write(dir, "health", valid);
  }
  write(dirs.shop, "health", { ...valid, revision: "earlier" });
  assert.throws(() => updateHealthBuilds(data, dirs), /Rebuild the shop/);
  assert.deepEqual(load(dirs.cart), valid);
  write(dirs.shop, "health", valid);
  // Correct values under the wrong key used to count as a complete inventory.
  write(dirs.shop, "index", { entries: { previous: { id: "order--save", type: "story" } } });
  assert.throws(() => updateHealthBuilds(data, dirs), /mismatched ID/);
  assert.deepEqual(load(dirs.cart), valid);
  write(dirs.shop, "index", { entries: { "order--stale": { id: "order--stale", type: "story" } } });
  assert.throws(() => updateHealthBuilds(data, dirs), /index.json/);
  assert.deepEqual(load(dirs.cart), valid);
  write(dirs.shop, "index", index);
  updateHealthBuilds(data, dirs);
  assert.equal(readHealthRevision(dirs.shop, "shop"), data.revision);
  assert.throws(() => readHealthRevision(dirs.shop, "unknown"), /inventory/);
  assert.throws(() => readHealthRevision(dirs.shop, " "), /book/);
  for (const dir of Object.values(dirs)) assert.equal(load(dir).inventory.stories.length, 2);
});

void test("layout reviews retain story links and skipped IDs without publishing browser traces or intentional anatomy", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "layout-review-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const sample = {
    book: "web",
    revision: "v1",
    viewport: { width: 420, height: 720 },
    capturedAt: new Date(0).toISOString(),
    checked: 2,
    unreadableStylesheets: 1,
    skipped: [{ id: "debts--error", reason: "private error trace" }],
    engine: "webkit",
    errors: [
      { id: "orders--small", source: "page", message: "private exception" },
      { id: "orders--small", source: "page", message: "other input" },
      { id: "orders--large", source: "bootstrap", message: "private trace" },
    ],
    rows: [
      {
        label: "header",
        variants: [
          { shape: "28px", stories: ["orders--small"] },
          { shape: "32px", stories: ["orders--large"] },
        ],
      },
      { label: "stable", variants: [{ shape: "16px", stories: ["orders--large"] }] },
    ],
    boundaries: [
      { classification: "component-anatomy", outer: "track", inner: "thumb" },
      {
        classification: "review",
        outer: "frame",
        inner: "group",
        outerEffects: ["border"],
        innerEffects: ["shadow"],
        emptySpacing: 8,
        stories: ["orders--small"],
      },
    ],
    anatomy: [{ host: "list", part: "order__item", tag: "li", stories: ["orders--large"] }],
  };
  const save = (samples) =>
    writeFileSync(join(dir, "structure.json"), JSON.stringify({ schemaVersion: 2, samples }));
  save([sample]);
  const {
    structure: [report],
    problems,
  } = evidence(dir);
  assert.deepEqual(problems, []);
  assert.equal(report.known, 1);
  assert.deepEqual(report.skipped, ["debts--error"]);
  assert.equal(report.engine, "WebKit");
  assert.deepEqual(report.pageErrors, ["orders--small"]);
  assert.deepEqual(report.setupErrors, ["orders--large"]);
  assert.doesNotMatch(JSON.stringify(report), /private|other input|thumb|stable/);
  save([sample, { ...sample, engine: "firefox", errors: [] }]);
  assert.deepEqual(
    evidence(dir).structure.map((s) => [s.engine, s.pageErrors]),
    [
      ["WebKit", ["orders--small"]],
      ["Firefox", []],
    ],
  );
  assert.deepEqual(
    report.groups.map((g) => g.variants.flatMap((v) => v.stories)),
    [["orders--small", "orders--large"], ["orders--small"], ["orders--large"]],
  );
  for (const bad of [
    [sample, sample],
    [{ ...sample, book: "other" }],
    [{ ...sample, rows: undefined }],
    [{ ...sample, engine: "unknown" }],
    [{ ...sample, errors: undefined }],
    [{ ...sample, errors: [{ id: "orders--large", source: "dropped" }] }],
  ]) {
    save(bad);
    assert.deepEqual(evidence(dir).structure, []);
    assert.equal(evidence(dir).problems.length, 1);
  }
});

void test("reuse counts static layouts in JSX and Lit once per source location", () => {
  const { inline } = storyInventory([
    {
      owner: "cart",
      path: "Card.stories.tsx",
      text: [
        "export default {title:'Card'};",
        'export const Card = {render: () => <div style={{display:"flex", gap:"1rem",}}/>};',
        'export const Example = {render: () => <div style={ { display: "flex", gap: "1rem" } }/>};',
        'const sample = { display: "flex", gap: "1rem" };',
        'const dynamic=<div style={{display:"flex",gap:measure()}}/>;',
        'const mixed=<div style={{display:"flex",gap:"1rem",...more}}/>;',
        'const single=<div style={{display:"flex"}}/>;',
        'const opposite=<div style={{gap:"1rem",display:"flex"}}/>;',
      ].join("\n"),
    },
    {
      owner: "lit",
      path: "Cart.stories.ts",
      text: [
        'export default {title:"Shop"};',
        "export const List={render:()=>html`",
        '<section style="display:flex; gap: 1rem;"></section>',
        '<!-- <div style="display:flex;gap:1rem"></div> -->',
        "`};",
        'const image=html`<div style="display:flex; gap:${space}"></div>`;',
      ].join("\n"),
    },
  ]);
  assert.equal(inline.checked, 4);
  assert.equal(inline.repeated.length, 1);
  const [row] = inline.repeated;
  assert.equal(row.value, "display: flex; gap: 1rem");
  assert.deepEqual(
    row.hits.map((h) => [h.path, h.selector, h.line]),
    [
      ["Card.stories.tsx", "div", 2],
      ["Card.stories.tsx", "div", 3],
      ["Cart.stories.ts", "section", 3],
    ],
  );
});

void test("literal review suggests only matching base values in the selected token family", () => {
  const data = styles(
    [
      file(
        "tokens",
        "theme.css",
        ":root{--order-weight-bold:700;--order-size:700;--order-weight-regular:400}",
      ),
      file(
        "cart",
        "price.css",
        ".total{font-weight:700;z-index:700;line-height:1.5}.price{font-weight:500}",
      ),
    ],
    {
      ...theme,
      tokenFor: (property, name) =>
        property === "font-weight" && name.startsWith("--order-weight-"),
    },
  );
  assert.deepEqual(
    data.literals.map((l) => [l.value, l.candidates]),
    [
      ["font-weight: 700", ["--order-weight-bold"]],
      ["font-weight: 500", []],
    ],
  );
});
