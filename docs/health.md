# Design system health

[UI Verifier](../README.md)

[Add optional calibration and journey comparisons](studies.md#show-the-evidence-in-storybook) to an existing dashboard.

## Add a health page

The project chooses the sources, ownership, book IDs and token prefix. Supply a `viteFinal` hook in the existing Storybook config. Keep `health.json` in the same directory as the preview. In development the plugin recomputes on request, sharing work across concurrent readers. A static build captures one snapshot.

```ts
import { readFileSync } from "node:fs";
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { healthPlugin } from "@mcp-b/ui-verifier/health/plugin";
import type { UserConfig } from "vite";

function viteFinal(config: UserConfig): UserConfig {
  const health = healthPlugin(() => {
    const paths = ["src/Order.stories.ts", "src/tokens.css", "src/order.css", "src/Order.tsx"];
    const isStory = (path: string) => /\.stories\.[cm]?[jt]sx?$/.test(path);
    return collectHealth({
      books: ["shop"],
      files: paths.map((path) => ({ path, owner: "checkout", text: readFileSync(path, "utf8") })),
      storyBook: (file) => (isStory(file.path) ? "shop" : undefined),
      styles: {
        tokenPrefix: "--orders-",
        role: (file) =>
          file.path.endsWith("tokens.css")
            ? "tokens"
            : !isStory(file.path)
              ? "component"
              : undefined,
      },
    });
  });
  return { ...config, plugins: [...(config.plugins ?? []), health] };
}
```

For files with the `component` role, the token inventory follows `var()` references in CSS, static `css` templates and literal JavaScript or TypeScript strings. It also recognizes `.getPropertyValue("--orders-text")`. If your code wraps that API, set `styles.tokenReaders` to a map of function names to zero-based argument indexes. For example, `new Map([["readDuration", 1]])` counts the second argument of `readDuration(element, "--orders-delay")`. Matching uses the local function name. Assign that role only to files you want counted.

Version 2 of the health report distinguishes four kinds of token use. Regenerate the JSON and Storybooks together when upgrading to 0.11. The browser evidence format stays the same.

| Result of `tokenUsage(token)` | What the scan found                                     | What to check                                    |
| ----------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| `direct`                      | Component styles or scripts read this token             | Open a path in `token.paths`                     |
| `indirect`                    | A component reaches this token through another property | Follow a reachable entry in `token.aliasSources` |
| `definitions`                 | Only other token or theme definitions refer to it       | Review the chain together before changing it     |
| `unreferenced`                | The scan found no incoming references                   | Check dynamic names and downstream users         |

`aliasSources` keeps the first path and line for each distinct referring property, including private names and theme overrides. Its `reachable` flag says whether a component can reach that property. A token can have both direct readers and referring definitions. A cycle alone does not count as use. `tokenUsage`, `matchesToken(query, token)` and `<TokenDetails token={token} />` are exported by `@mcp-b/ui-verifier/dashboard` for custom views. To show a swatch or a shorter label in grouped lists, pass non-interactive content as `summary` and include the token name. The disclosure, value and dependency list stay the same. Set `DashboardOptions.sourceHref(path, line?)` to return a repository URL for the reviewed commit. Omit it to render paths as text.

These are static references. Dynamic names, interpolated templates and downstream applications can still use a token. Only stylesheets and static CSS templates contribute to CSS declaration totals.

Include this MDX file in the `stories` glob with `@storybook/addon-docs` enabled.

```mdx
import { Meta } from "@storybook/addon-docs/blocks";
import { HealthDashboard } from "@mcp-b/ui-verifier/dashboard";
import "@mcp-b/ui-verifier/storybook/health.css";

<Meta title="Health" />

<HealthDashboard options={{ books: { shop: "Orders" } }} book="shop" />
```

Match the files selected by your Storybook config. A CSS module such as `Order.stories.module.css` belongs in the style scan. Counting it as a story file would mark the inventory incomplete. After a static build, compare the story IDs with the entries of type `story` in `index.json`. The reader supports both `meta.story(...)` and `meta.type<...>().story(...)`.

The page links findings back to stories and source paths. If a refresh fails, the JSON download still contains the last report shown on the page. Duplicate story bodies, repeated rules, local custom properties and tokens with no reachable use in the supplied files are review leads. Consumers outside those files can still use the tokens. A source inventory alone supplies no browser passes. To include runs, pass a browser plan and evidence paths to `collectHealth`. Include build configuration and dependencies in `sourceRevision(files, extra)` when they affect the output.

### Track screen steps

Pass the same [screen targets](screens.md#declare-the-steps) to the addon and to `collectHealth` with `screenTargets: { shop: targets }`. Replace `shop` with the key for that book. When you supply your own build revision, include the plan and fixture files. With the default revision, changing the plan invalidates earlier results.

Open **All reports → Test results → Screen steps**. Each step counts once per book, story ID and name. Expand a row for its measurements, story and source. A passing step needs a pass in every current sample of that book. Any error or failure takes precedence. A missing result or a mix of exclusions and passes needs evidence. A step excluded in all samples stays excluded. Older scans cannot satisfy a step.

An amber **Advisory** means all observed failures of the step were warnings. A required failure remains red even if another sample only warns. For a [render step](rendering.md), the expanded row includes the number of commits, the allowed limit and the number of updates in the control. Different counts stay separate by scenario.

If Vite reloads the first time you open the MDX page, [include the dashboard in dependency optimization](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/storybook-health.ts) alongside existing entries. This keeps Vite from discovering it halfway through the first render.

The optional target list makes gaps visible even before a scan or if a story disappears. Without it the dashboard can show only steps present in current results. A missing viewport will only be visible if its scan is present. Check the planned scenarios separately. See the [Orders scorecard](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/measure-screens.ts) for two viewport sizes and a static refresh.

### Find lost keyboard focus

Use a trusted, disposable static build. The optional keyboard scan activates real controls. It checks where focus lands after a key press and after dismissing a new popup. Use the same book ID as `collectHealth`.

```sh
mkdir -p results
pnpm exec verify-ui focus storybook-static --book shop --sample --json > results/keyboard.json
```

Keep the JSON even if the command exits with findings. In CI, preserve the exit status while collecting the report. Add `keyboard` to the existing evidence options and refresh the built dashboard using the same inputs that produced it.

```ts
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { updateHealthBuilds } from "@mcp-b/ui-verifier/health/builds";

const data = collectHealth({
  ...options,
  evidence: { ...options.evidence, folder: "results", keyboard: ["keyboard.json"] },
});
updateHealthBuilds(data, { shop: "storybook-static" });
```

Open **All reports → Test results → Keyboard**. Each ring counts the controls checked in one run. A skipped control earns no pass. Failures appear first, grouped by component and symptom. Expand a row for the story, source and replay command. Replace `storybook-static` with your build path. Control numbers start at one. Use the original selector for a custom scan. The saved report omits the selector.

The keyboard detail shows how many stories with eligible controls received at least one check. A scan can load a story and skip every control in it. Use [`--sample-variants`](browser.md#choose-how-much-to-check) to include one repeated control per story alongside the first occurrences. A skipped control has no result.

Give each book, key and viewport its own file. The same control checked at two widths counts twice. A story that could not start is listed separately. Missing files, mismatched revisions and invalid counts need fresh evidence. A pass says where focus landed for that activation. Check Tab order, destination pages and the action's effect separately.

### Count generated controls

The Stories view searches explicit CSF controls by default. To include generated controls, pass a `controlSource` function to `collectHealth` or as the third argument of `storyInventory`. The function runs once per story file. Supply the editable keys your renderer exposes, including any suffixes it adds for slots or attributes.

```ts
controlSource: ({ book, component }) => {
  if (book !== "elements") return;
  return {
    disabled: true, // The project preview opts into Controls per story.
    names: component?.kind === "literal" ? inputsByTag.get(component.name) : undefined,
  };
},
```

The inventory applies literal meta and story settings such as `parameters.controls.disable`, include and exclude arrays, `control: false` and `table.disable`. Explicit controls win when names overlap. The `generated` list is a subset of `controls.names`. A story with both sources counts once. Include the metadata inputs in your revision. Browser checks still need to confirm that changing a control changes the example.

### Save an interactive report

Build a single HTML file from the same JSON and dashboard entry used in CI. Reviewers can open it directly from disk, filter the results and download the original JSON. A saved report has no refresh button. By default story references become plain text. Set `options.href` to link to a permanent build or a versioned source file.

Use a local entry such as [the Orders example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/standalone.tsx). Import the charts, styles and options you use in Storybook.

```tsx
import { createRoot } from "react-dom/client";
import { HealthDashboard, readHealthPage } from "@mcp-b/ui-verifier/dashboard";
import "@mcp-b/ui-verifier/storybook/health.css";
import { options } from "./health";

const { root, file } = readHealthPage();
createRoot(root).render(<HealthDashboard book="shop" options={options} file={file} />);
```

After producing `health.json`, run this code from the consumer with Vite, React and React DOM installed.

```js
import { readFile, writeFile } from "node:fs/promises";
import { buildHealthPage } from "@mcp-b/ui-verifier/dashboard/build";

const report = await readFile("health.json", "utf8");
const html = await buildHealthPage({ entry: "./standalone.tsx", report });
await writeFile("health.html", html);
```

The builder uses [Vite library mode](https://vite.dev/guide/build.html#library-mode) with the project config and env file loading disabled. Bundle all assets locally. A saved page blocks network requests. Use a trusted entry and keep secrets out of reports. You can pass a `context` map of public strings, such as a commit ID, and read it alongside `root` and `file`. The metadata stays outside the downloaded JSON. The builder validates report structure. Apply your normal evidence checks before sharing the file.

### Decide what to do next

Host charts appear as soon as a report loads. A failed check stays above them so the fix is visible even on a small screen. With no failures, the next action below the charts covers a warning that needs review or missing results. One story flagged at several widths appears once, with links to the examples the host can open. The [label check](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html) asks you to compare the visible words with the accessible name. A warning alone cannot tell you whether to change a control.

Expand **What passed** entries to see the scope of a successful run. If more work remains, **Other checks** includes those items too. **All reports** opens the detailed comparisons, inspection tools and JSON download. Use **Test results** to inspect unknowns, errors and deliberate counterexamples separately. **Refresh** reads the latest file without starting a browser run.

For project-specific checks, pass a `validate` type guard and an `extend` callback to `HealthDashboard`. Return `summary` as an array of `HealthCheck` from `@mcp-b/ui-verifier/dashboard/components`. Each item has a title and expandable details. Set `state: "passed"` only when the check covered the displayed build. Use `"failed"`, `"review"` or `"pending"` with an `explanation` and an `action` button label for work that remains. Return `setup` to show your own instructions when browser results are missing.

### Use your own charts

Pass components in `options` to use the same charts as your application. Both hooks are optional. The [orders example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/health.tsx) uses a small SVG and native meters.

- `Highlights` receives `{ data, book }` on the landing page. It stays visible when you change report tabs. Put longer comparisons in the `overview` element returned by `extend`. Read from this displayed report so refresh, download and visuals stay in sync.
- `Comparison` replaces the local property distribution and interaction coverage charts. It receives `{ label, rows }`. Each row supplies a label, count, total and formatted text. Scale each count against its own total and handle zero totals without division. Keep the exact text available to assistive technology.

Import `DashboardOptions` and `ComparisonProps` from `@mcp-b/ui-verifier/dashboard/components`. Define the components outside the render function to preserve their local state across refreshes. Without a custom comparison the dashboard draws labeled bars with CSS.

### Show component results

The Stories search includes the component declared in [CSF metadata](https://storybook.js.org/docs/api/csf#default-export). A file named `Order.stories.tsx` can cover `Cart`. The optional `story.component` field records `{ kind: "import", module: "./Cart", name: "Cart" }` for a named import or `{ kind: "literal", name: "order-quantity" }` for a string. Aliases keep the exported name. Default imports use `default`. Dynamic values and local wrappers stay unresolved.

Use the module and your package catalog to link files. Restrict paths to sources included in the audit. A declared component alone cannot establish which children a custom render function mounted or which files passed a check.

Use `componentResults(data)` from `@mcp-b/ui-verifier/health/behavior` inside a chart or a table. It groups the report by book and full Storybook title, so two components called Button stay separate. Each group has `rows` containing the story and its linked browser checks. `played` counts stories with authored play functions. `passed`, `failed` and `pending` count individual checks, including errors under failed.

Use `suiteTimings(report.behavior)` from `@mcp-b/ui-verifier/health/behavior` to rank measured suites by duration. Each row includes the suite name, engine, outcome and `durationMs`. Failed runs stay visible. Older builds and missing measurements stay out of the ranking. These [browser timings](browser.md#split-slow-suites-across-jobs) cover a suite that can visit many stories. Use the Vitest reporter for the duration of a single story.

A story with no checks has no browser result. Avoid showing it as a pass. Results need a matching renderer, story ID and current suite run. Checks for a whole page stay in the browser report. An interrupted run without a browser version cannot contribute a pass.

### Reuse Storybook test results

Add a [Vitest reporter](https://vitest.dev/advanced/reporters) to the project that runs the [Storybook Vitest addon](https://storybook.js.org/docs/writing-tests/integrations/vitest-addon). Keep your existing console reporter. Give each shard its own file and use the same source revision when collecting the health report.

```ts
import { storybookReporter } from "@mcp-b/ui-verifier/vitest/storybook";

const reporters = [
  "default",
  storybookReporter({ book: "shop", revision, outputFile: "results/shop-1.json" }),
];
```

Pass `evidence: { folder: "results", storyTests: ["shop-1.json", "shop-2.json"] }` to `collectHealth` for a two-shard run. Use one project per book. Stale, interrupted, duplicate or incomplete sets add a problem and supply no results. Run the full project when reporting on the whole book. A filtered run can only describe the stories it executed.

`componentResults(report)` exposes each matched story's `row.test` with its state, duration in milliseconds and retry count. A passing render can have no play steps. Keep targeted browser checks separate. Summing test durations measures work across parallel workers, so the total can exceed elapsed time. Tests without a unique match in that book count toward `unlinked`. The reporter uses the addon's `storyId` metadata and omits test titles, failure details and logs.

### Inspect HTML examples

Attach the result of `checkMarkup` to the report returned by `collectHealth`. **Overview** shows coverage and **All reports → Test results → Markup** lists failures and incomplete checks. Projects without this input keep the existing views. Assign `null` if the checks are expected but definitions are missing.

```ts
import { readFileSync } from "node:fs";
import { checkMarkup } from "@mcp-b/ui-verifier/docs/markup";
import type { HealthReport } from "@mcp-b/ui-verifier/health";
import { tokenNames } from "@mcp-b/ui-verifier/html";
import { readManifests } from "@mcp-b/ui-verifier/manifest";

export function addExamples(report: HealthReport) {
  const text = (path: string) => readFileSync(path, "utf8");
  const path = "checkout.html";
  report.markup = checkMarkup([{ path, text: text(path), format: "html" }], {
    contracts: readManifests([text("custom-elements.json")]),
    tokens: tokenNames(text("tokens.css")),
    stories: report.inventory.stories,
  });
}
```

Include the inputs in the source revision. The [Orders config](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/config.ts) reads each file once. Use `format: "markdown"` or `"jsdoc"` for fenced HTML, or `"template"` for tagged templates. The default tag is `html`. The optional `include` filter applies to both files and examples.

The three `coverage` counts add up to the number of examples. A complete check can still find a defect. Partial checks inspect literal parts but leave some behavior unknown, for example when a script runs. Interpolated tagged templates are skipped. An example can contribute several observations. A diagnostic includes `story.book` and `story.id` only when one story owns the source line. A link lets you inspect that story and carries no browser verdict.

### Audit layout in source

Pass a `layout` policy to `collectHealth` to add **Overview → Layout rules**. The standalone API takes the same array of sources. Each finding carries its file, line, rule, severity and source excerpt. The report also gives the count in `files` and the sorted list of selected source paths in `paths`. Match component files by their full path. Show a clean result only for paths in the scan.

```ts
import { layoutInventory } from "@mcp-b/ui-verifier/health/layout";
import { type Source } from "@mcp-b/ui-verifier/health/source";

export function checkCheckout(files: Source[]) {
  return layoutInventory(files, {
    scope: "Checkout components",
    include: (file) => file.owner === "checkout" && !file.path.endsWith("/tokens.css"),
    trackFill: "--orders-flex-track",
    breakpoint: { token: "--orders-compact", value: "42rem", definitionPath: "src/tokens.css" },
    lengths: [
      { token: "--orders-gutter", lengths: [".5rem", "8px"], severity: "review" },
      {
        token: "--orders-sidebar",
        lengths: ["14rem", "224px"],
        properties: ["inline-size", "grid-template-columns"],
        severity: "review",
      },
    ],
    scriptSizes: new Map([[224, "--orders-sidebar"]]),
    physical(file, selector, property, comment) {
      if (
        file.path === "src/menu.css" &&
        selector === ".menu" &&
        (property === "left" || property === "top") &&
        comment === "Anchor origin"
      ) {
        return {
          severity: "review",
          message: "Check that the menu follows its trigger in LTR and RTL.",
        };
      }
    },
  });
}
```

The checker uses PostCSS, CSS tokens and the TypeScript syntax tree. It reads plain CSS, static `css` templates, JSX style objects and numeric size declarations. It keeps the original source lines in static templates. The grid and viewport rules also check string values in JSX style objects, including unambiguous module constants. Reusing one object at multiple call sites counts its definition once. Dynamic values, spreads and imports need a rendered check. Include the token definition in `files` even if the component filter excludes it. A missing definition or a different value reports a violation at the source and at affected container conditions.

A sidebar width and a list height can both be 14rem. Use `properties` to limit a length rule to the CSS declarations where the token makes sense. In the example, a grid column can trigger a sidebar review, while `max-block-size: 14rem` stays independent. Use CSS property names, including the specific longhands or shorthands you want checked. Omit the list for all supported layout properties. An empty list or an unsupported property is an error. Different tokens can share a value if their property lists do not overlap.

The checker makes no assumption about root font size. A declaration can document an intentional value by naming its token in the immediately preceding comment. The `physical` callback receives the source, selector, property and the comment directly above that declaration. It falls back to a comment immediately above the owning rule so a coordinate pair can share a rationale. Starting with 0.9, return `{ severity: "review", message }` for intentional offsets. Only the optional message enters the report. Returning `undefined` keeps the default rule. Returning `"skip"` skips that physical property check. Use `spacing` to suggest role-specific alternatives and `fillHost` to match class names to an explicit JSX recipe. These are source hints. A matching recipe in a file does not establish the runtime tree. Check wrapping, direction and input behavior in the browser.

**Reuse → Inline** compares complete sequences of two or more layout declarations in story files. It reads inline JSX objects with string values and literal `html` templates. Shared bindings, computed values, mixed visual styles and interpolated templates are outside the count. Use `storyInventory(files, bookFor).inline` for the same numbers and source lines without the UI. Review behavior at narrow widths before consolidating a row into a wrapping utility.

### Size a centered example

Import the optional canvas rules once in the Storybook preview. They let the centered root and its direct children shrink inside a narrow host. A renderer may insert another element between the canvas and the example. Put `data-story-frame` on the example in that case.

```ts
import "@mcp-b/ui-verifier/storybook/canvas.css";
import { storyWidth } from "@mcp-b/ui-verifier/storybook/workbench";

const frame = { inlineSize: storyWidth("22rem") };
```

`storyWidth` caps the example at the viewport's inline size less the total padding. Its second argument defaults to `"2rem"` for Storybook's centered and padded layouts. Supply the combined padding when the preview has its own spacing. A fullscreen example can usually fill its parent with `inline-size: 100%`.

### Reuse a browser visit

Both `reviewStories` and `reviewBuild` accept a `filter` and an asynchronous `onRendered(page, id)` callback from the trusted caller. The callback runs after the initial DOM scan and before the page closes. Save a local screenshot or check additional DOM facts without another navigation. A failed callback makes that story incomplete. The initial frame excludes play functions, so identical captures can have different interaction coverage.

For time-sensitive fixtures, both functions accept `fixedTime` as a `Date`. The [Playwright clock](https://playwright.dev/docs/clock) sets wall time before the story loads and lets timers run normally. Set `locale` and `timezoneId` on `reviewBuild` or inside `context` on `reviewStories` to keep date formatting consistent.

For literal review, supply `styles.tokenFor(property, tokenName)` to limit matching base values to relevant token families. Check overrides and component roles before applying suggestions. Numeric font weights count as typography literals.
