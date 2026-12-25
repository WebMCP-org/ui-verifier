# UI Verifier

Use the same checks from a Storybook panel, a Node process or CI. Point the kit at the implementation and declare what a particular story promises. The first useful question for an approval button is whether it approves the record currently on screen, even if its label stayed the same.

This private package has no published release. All public entry points are in [package.json](./package.json). Application components need no dependency on the verifier. The [Orders example](./tests/consumer/.storybook/main.ts) runs the same policy and health report on two independent Storybooks, one React and one native custom elements.

## Try a packed install

Use Node 24.11 or newer. In this workspace, run the following from the repository root after installing dependencies and the Playwright Chromium browser.

```sh
vp install --frozen-lockfile --ignore-scripts
vp exec playwright install chromium
vp run test:consumer
pnpm pack --pack-destination /tmp
```

The [consumer test](./tests/pack.mjs) builds and packs the kit, then installs the result in temporary projects outside this workspace. It checks an HTML consumer without React, Vite, Storybook or Vitest, a strict TypeScript consumer, a Vitest quality report and both Storybooks on stock Vite. A broken quantity field displays zero after reset but submits one. The test requires a failing browser trace for that version and a passing trace for its repair. It also checks the dashboard at 320px and runs a project-defined suite. Set `UI_VERIFIER_PNPM_STORE` to share a pnpm cache.

In a second project, install the resulting tarball as a **development dependency**. The addon uses Storybook 11.1 with the Vite builder. For browser commands install Playwright and Vite, then the browsers you plan to use. The dashboard uses React inside Storybook Docs with either renderer. The core, markup and service APIs run independently.

```sh
pnpm add -D /tmp/mcp-b-ui-verifier-0.2.0.tgz
pnpm exec verify-ui check src/ApproveButton.tsx --json
```

## Add to an existing Storybook

Add one [preset](https://storybook.js.org/docs/addons/writing-presets) to the existing addons array. The preset installs a preview and a manager panel. It reads declared inputs, watches them during development and emits `ui-verifier.json` next to `index.json` during a static build.

```ts
// .storybook/main.ts
addons: ["@mcp-b/ui-verifier/storybook"];
```

For [CSF 4](https://storybook.js.org/docs/addons/addon-migration-guide) also register the preview addon in the existing factory. A factory composes its own addons, so it skips legacy preset annotations. This applies equally to the generic and organization presets.

```ts
// .storybook/preview.ts
import { definePreview } from "@storybook/react-vite";
import uiVerifier from "@mcp-b/ui-verifier/storybook/addon";

export default definePreview({ addons: [uiVerifier()] });
```

An organization can supply a single addon of its own. The [example policy](./src/sigvelo.ts) and [its preset](./src/storybook/sigvelo.ts) show how to prepend locked rules to a project policy. To use that policy here, choose `@mcp-b/ui-verifier/sigvelo/storybook` as the addon name and leave `recommended` out of the project's parents.

To opt in to a source proof and browser replay, replace that entry with the configured form. All file paths are relative to the Vite project root. Match keys to the story IDs in the built index.

```ts
import { recommended } from "@mcp-b/ui-verifier";
import type { Options } from "@mcp-b/ui-verifier/storybook";

const options = {
  preset: {
    name: "billing",
    version: "1.0.0",
    extends: [recommended],
    rules: {
      RC01: { severity: "error", targets: ["billing-approval--review"] },
      ST08: { severity: "error", targets: ["billing-approval--review"] },
    },
  },
  targets: {
    "billing-approval--review": {
      memo: { file: "src/ApproveButton.tsx" },
      action: {
        first: "#first-invoice",
        next: "#next-invoice",
        selected: "#current-invoice",
        invoke: "#approval button",
        committed: "#approved-invoices",
        records: ["1042", "1043"],
      },
    },
  },
} satisfies Options;

// One entry inside the existing addons array
const verifier = { name: "@mcp-b/ui-verifier/storybook", options };
```

Use a safe fixture with one matching element per selector. The browser will click the control. Observe the selected and recorded identifiers separately. Missing or ambiguous observations are unknown. Run against a trusted static build.

```sh
pnpm exec storybook build
pnpm exec verify-ui stories storybook-static --story billing-approval--review --json
```

Repeat `--story` or select a substring with `--filter`. The standalone defaults are a dark 320 × 780 viewport, reduced motion, four workers and a 15,000 ms timeout per wait. Use `--width`, `--height`, `--theme`, `--motion no-preference`, `--forced-colors`, `--workers` and `--timeout` to pin the run. A story can override its requested theme. `--initial` requests Storybook's embedded render without the play function. Independent configured actions can still run. A contract requiring events during play will report missing observations.

The CLI serves a trusted static build on loopback. Every story gets a fresh Chromium context. External HTTP requests are blocked and counted, and service workers are disabled. Provide local assets and deterministic fixtures. A successful render alone does not exercise an interaction. The report distinguishes `rendered`, `initial`, `played` and `failed`. The runner checks the render phases as well as Storybook's final status. See [Storybook interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing).

## Check which record an action affects

The `action` adapter reads the selected ID before clicking. Give `committed` an independent log with one direct element per callback. Each element contains the synthetic record ID. A last-value label can hide two identical calls. Clear the log when resetting the fixture.

For other interactions, use `checkActionTrace` from the package root. Choose the expected identity independently of the component. Observe the visible identity before activation and read the cumulative callback or navigation log after each step settles.

```ts
import { checkActionTrace } from "@mcp-b/ui-verifier";

const result = checkActionTrace(
  "Lookup",
  {
    records: ["A", "B"],
    steps: [
      { action: "Enter while searching", target: null },
      { action: "Select the latest result", target: "B" },
    ],
  },
  [{ effects: [] }, { displayed: "B", effects: ["B", "B"] }],
);
```

This example fails on step two. The second commit violates the count even though its ID is correct. One step can group an accidental repeat. Give an intentional second decision its own step. The first failing prefix includes only declared IDs. Unmapped IDs are redacted. A missing log is unknown. Use `"browser"` as the fourth argument only for actual browser observations. Each result covers the supplied trace.

## Check how parts fit together

To discover an existing return tree, run `pnpm exec verify-ui composition src/Account.tsx --propose Account`. The output lists locations, named slots and conditional arms, or a reason the projection is unknown. Review the evidence and author an independent contract before enforcing it. A proposal has no verdict. The `./composition` entry exports `proposeJsxComposition` and `inspectJsxImports` for local analysis. The latter counts lexical uses of named imports, including references inside callbacks. Invocation and reachability require separate evidence.

Suppose a signed-out account needs one login in the shell. For a signed-in account the profile belongs in the shell's panel and the login must disappear. Save the contract as `account.json`.

```json
{
  "id": "account",
  "version": "1",
  "component": "Account",
  "parts": [
    { "part": "Shell" },
    { "part": "Login", "owner": "Shell", "when": { "signedIn": false } },
    { "part": "Profile", "owner": "Shell", "slot": "panel", "when": { "signedIn": true } }
  ]
}
```

```sh
pnpm exec verify-ui composition src/Account.tsx --contract account.json --json
```

The [source adapter](./src/jsx-composition.ts) reads TSX without importing the app. Each named part must occur exactly once at its declared owner and slot whenever all its conditions hold. Otherwise it must be absent. Leave out `owner` for a root and `slot` for ordinary children. Include every owner as a part. Extra occurrences elsewhere fail. A component with two independently owned copies needs a smaller contract at the repeated component boundary.

Source contracts can specify `"closedChildren": ["Shell"]` when every direct child of that owner must be declared. This also checks conditional children and fragments. It leaves other owners and named props open. Unresolvable children and spreads return unknown. A rendered selector contract only counts named matches.

The [checker](./src/composition.ts) enumerates every assignment to the independent predicates in the contract and projected return tree. A misplaced profile produces a witness such as `signedIn=true`, expected `Shell.panel`, observed `Shell.children`. Among failing assignments it reports one with the fewest true conditions. Predicate combinations can include states the app cannot reach. A pass proves the stated placement property of this finite model.

- Use a named top-level function or arrow, a final return, and optional guarded early returns. The projection follows fragments, constant JSX values, arrays, explicit JSX props and object fields such as `bar.actions`. Tags use their local JSX names.
- Name conditions as they appear in TypeScript, for example `viewer`, `items.length` or `view.kind === "home"`. Negation flips the value of the same predicate. The checker assumes a predicate stays stable during one evaluation.
- Runtime values, component internals and the contents of an imported helper are outside the source claim. A declared tag under unsupported control flow, an ambiguous slot override or a budget overrun returns `unknown`. The default is 256 assignments. Set `maxCases` up to 4,096 on a source contract.
- A malformed contract, missing owner or ownership cycle is a configuration error. The [tests](./tests/composition.test.mjs) include negative examples.

For a second, independent observation, give the Storybook target a rendered contract. Here the panel becomes a real section in the DOM. Transparent layout wrappers can sit between named parts. This example observes only the signed-in story.

```ts
import account from "./account.json";

const targets = {
  "account--signed-in": {
    composition: [{ file: "src/Account.tsx", contract: account }],
    renderedComposition: [
      {
        id: "account-panel",
        version: "1",
        selectors: {
          shell: '[data-slot="account"]',
          panel: '[data-slot="panel"]',
          profile: '[data-slot="profile"]',
          login: '[data-slot="login"]',
        },
        parts: [
          { part: "shell" },
          { part: "panel", owner: "shell" },
          { part: "profile", owner: "panel", when: { signedIn: true } },
          { part: "login", owner: "shell", when: { signedIn: false } },
        ],
        facts: { signedIn: true },
      },
    ],
  },
};
```

The [browser adapter](./src/composition-dom.ts) checks the mounted canvas, including hidden elements. It follows open shadow roots and assigned slots, counting a distributed child once. Use `openRoots` for the names of hosts whose shadow trees are required, and `scope: "document"` to include portals. A portal outside its trigger has its own physical owner. A missing selector, required shadow tree or condition leaves the observation unknown. Overlapping selectors are ambiguous and produce an error.

Play functions can also call `checkRenderedComposition(canvasElement, id, contract)` from `@mcp-b/ui-verifier/web` before and after an action. Verify focus, reachability, visible text and outcomes separately. See the [packed multi-renderer example](./tests/consumer/.storybook/main.ts) for a native slot and a React form.

## Add a health page

The project chooses the sources, ownership, book IDs and token prefix. Supply a `viteFinal` hook in the existing Storybook config. Keep `health.json` in the same directory as the preview. In development the plugin recomputes on request, sharing work across concurrent readers. A static build captures one snapshot.

```ts
import { readFileSync } from "node:fs";
import { collectHealth, healthPlugin } from "@mcp-b/ui-verifier/storybook/health";
import type { UserConfig } from "vite";

function viteFinal(config: UserConfig): UserConfig {
  const health = healthPlugin(() => {
    const paths = ["src/Order.stories.ts", "src/tokens.css", "src/order.css"];
    return collectHealth({
      books: ["shop"],
      files: paths.map((path) => ({ path, owner: "checkout", text: readFileSync(path, "utf8") })),
      storyBook: (file) => (file.path.includes(".stories.") ? "shop" : undefined),
      styles: {
        tokenPrefix: "--orders-",
        role: (file) =>
          file.path.endsWith("tokens.css")
            ? "tokens"
            : file.path.endsWith(".css")
              ? "component"
              : undefined,
      },
    });
  });
  return { ...config, plugins: [...(config.plugins ?? []), health] };
}
```

Include this MDX file in the `stories` glob with `@storybook/addon-docs` enabled.

```mdx
import { Meta } from "@storybook/addon-docs/blocks";
import { HealthDashboard } from "@mcp-b/ui-verifier/storybook/dashboard";
import "@mcp-b/ui-verifier/storybook/health.css";

<Meta title="Health" />

<HealthDashboard options={{ books: { shop: "Orders" } }} book="shop" />
```

The page links findings back to stories and source paths. If a refresh fails, the JSON download still contains the last report shown on the page. Duplicate story bodies, repeated rules, local custom properties and tokens with no reachable use in the supplied files are review leads. Consumers outside those files can still use the tokens. A source inventory alone supplies no browser passes. To include runs, pass a browser plan and evidence paths to `collectHealth`. Include build configuration and dependencies in `sourceRevision(files, extra)` when they affect the output.

### Audit layout in source

Pass a `layout` policy to `collectHealth` to add **Overview → Layout rules**. The standalone API takes the same array of sources. Each finding carries its file, line, rule, severity and source excerpt.

```ts
import { layoutInventory, type Source } from "@mcp-b/ui-verifier/storybook/health";

export function checkCheckout(files: Source[]) {
  return layoutInventory(files, {
    scope: "Checkout components",
    include: (file) => file.owner === "checkout" && !file.path.endsWith("/tokens.css"),
    trackFill: "--orders-flex-track",
    breakpoint: { token: "--orders-compact", value: "42rem", definitionPath: "src/tokens.css" },
    lengths: [{ token: "--orders-gutter", lengths: [".5rem", "8px"], severity: "review" }],
    scriptSizes: new Map([[224, "--orders-sidebar"]]),
  });
}
```

The checker uses PostCSS, CSS tokens and the TypeScript syntax tree. It reads plain CSS, static `css` templates, JSX style objects and numeric size declarations. It keeps the original source lines in static templates. The grid and viewport rules also check string values in JSX style objects, including unambiguous module constants. Reusing one object at multiple call sites counts its definition once. Dynamic values, spreads and imports need a rendered check. Include the token definition in `files` even if the component filter excludes it. A missing definition or a different value reports a violation at the source and at affected container conditions.

Choose which exact CSS dimensions share a role. The checker makes no assumption about root font size. A declaration can document an intentional value by naming its token in the immediately preceding comment. The `physical` callback receives the source, selector, property and the comment directly above that declaration. It falls back to a comment immediately above the owning rule so a coordinate pair can share a rationale. Return `review` to keep intentional offsets visible. Use `spacing` to suggest role-specific alternatives and `fillHost` to match class names to an explicit JSX recipe. These are source hints. A matching recipe in a file does not establish the runtime tree. Check wrapping, direction and input behavior in the browser.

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

## Add a browser suite

Use the [matrix runner](./src/storybook/matrix.ts) for product-specific actions. It serves builds on loopback, creates a context for each suite and browser, and records a result for each check. Comparisons use strict deep equality. Pass only non-sensitive observations. The report can include labels, expected and observed values.

```js
import { runBrowserMatrix } from "@mcp-b/ui-verifier/storybook/testing";

const { exitCode } = await runBrowserMatrix({
  books: { shop: { directory: "storybook-static" } },
  engines: ["chromium"],
  out: "test-results/reset.json",
  suites: {
    reset: async ({ open, check, page }) => {
      await open("shop", "order--repaired");
      await page.getByRole("button", { name: "Increase" }).click();
      const value = await page.locator("form").evaluate((form) => {
        form.reset();
        return new FormData(form).get("quantity");
      });
      check("Reset clears the submitted quantity", value, "0");
    },
  },
});
process.exitCode = exitCode;
```

Suites run one at a time by default. Set `concurrency: 2` for independent headless suites. Headed windows share a pointer and keyboard focus, so those suites always run in series. Each gets its own browser context. Completed suites appear in selection order even if they finish out of order. A partially executed suite stays missing in the saved report.

Omit `engines` to run Chromium, Firefox and WebKit. Use `launchOptions(engine)` for [Playwright launch settings](https://playwright.dev/docs/api/class-browsertype#browser-type-launch) shared by all suites on that engine. Use `context(engine, suite)` for page settings such as touch input or locale. The [packed example](./tests/consumer/check-health.mjs) also uses the standalone preview server, inventory and scorecard.

### Check a required control before input

An automated tap can scroll a clipped control into view. In a Playwright suite, sample its position first. This also works on a page without the addon.

```js
import { checkReachability } from "@mcp-b/ui-verifier/web";

const save = page.getByRole("button", { name: "Save" });
const result = await save.evaluate(checkReachability);
if (result.outcome !== "pass") throw new Error(result.reason);
await save.click();
```

In a story's play function, call `await checkReachability(button, panel)` with the actual elements to require containment in a particular panel. The check allows one CSS pixel of rounding, includes ancestor clipping and follows center hits through slots and shadow hosts. It returns `unknown` if a shadow host could intercept the press through generated content and the browser omits that host from its inner hit stack. Check the actual action result separately.

For controls that use a single CSS outline, capture the resting control or wrapper just before moving keyboard focus to it.

```js
import { captureOutline, checkKeyboardOutline } from "@mcp-b/ui-verifier/web";

const before = captureOutline(wrapper);
await userEvent.tab();
const focus = checkKeyboardOutline(input, before, wrapper);
if (focus.outcome !== "pass") throw new Error(focus.reason);
```

Omit the third argument when the control paints its own outline. These checks measure focus, outline style, width and color. Use visual review for contrast against the surrounding pixels.

### Check which CSS a browser accepts

For a suite that checks source alongside an installed preview, compare `revisions.shop` from the suite context with the source revision from your health report. Rebuild when they differ. Pass the same files to the [CSS probe](./src/storybook/css-support.ts).

```js
import { checkStyleSupport } from "@mcp-b/ui-verifier/storybook/testing";

const { checked, rejected } = await checkStyleSupport(page, [
  { owner: "shop", path: "cart.css", text: ".cart { margin-block: -var(--gap) }" },
]);
for (const { path, line, property, value } of rejected) {
  console.log(path, line, property, value);
}
```

The probe sends CSS property and value pairs to [`CSS.supports`](https://www.w3.org/TR/css-conditional-3/#dom-css-supports) in the current browser. It accepts stylesheets and literal Lit CSS templates. It skips custom property definitions and descriptors outside style rules. Each rejection includes the selector and whether the same block has an accepted declaration for that property. Media queries, feature queries, the cascade and variable substitution still need a rendered check.

For example, all three engines reject `margin-block: -var(--gap)`. The valid expression is [`calc(-1 * var(--gap))`](https://www.w3.org/TR/css-values-4/#calc-func). After fixing it, compare the row with its neighbors and try activating both edges. A browser can also reject a feature that another browser uses. Keep those results for review and select the properties that your own suite requires.

## Measure installed assets

Use the same browser context for a cold visit and a return visit. Supply the actual built files and wait for an outcome that matters to the user. This example assumes an Orders build with immutable JS and CSS filenames in a flat output directory.

```js
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { serveAssets, measureAssets, changedPixels } from "@mcp-b/ui-verifier/storybook/testing";

const dir = "./dist";
const files = readdirSync(dir).map((name) => ({
  path: "/" + name,
  body: readFileSync(join(dir, name)),
}));
const browser = await chromium.launch();
const server = await serveAssets(files);
try {
  const page = await browser.newPage({ reducedMotion: "reduce", serviceWorkers: "block" });
  async function visit() {
    const start = server.requests.length;
    await page.goto(server.base + "/index.html");
    await page.getByRole("button", { name: "Review order" }).waitFor();
    const metrics = await measureAssets(page, server.requests, start);
    return { metrics, image: await page.screenshot({ animations: "disabled" }) };
  }
  const cold = await visit();
  await page.goto("about:blank");
  const warm = await visit();
  console.log(cold.metrics, warm.metrics, await changedPixels(page, cold.image, warm.image));
} finally {
  await server.close();
  await browser.close();
}
```

The loopback server gzips responses and caches assets with immutable URLs. HTML always reloads. Give concurrent trials separate servers. `js` and `css` count compressed body bytes that the server sent. `transfer` comes from browser resource timing and includes headers. The result also includes cache hits, linked stylesheets, layer names and horizontal overflow. Compare screenshots at equal dimensions. A different size needs its own review. The [independent consumer](./tests/consumer/check-health.mjs) covers both paths.

## Save a searchable report

A full scan writes a raw JSON file for each viewport and book. Open `current-scorecard.html` in the output folder to filter failures, unknowns and errors, inspect the witness or copy a replay command.

```js
import { runScorecard } from "@mcp-b/ui-verifier/storybook/testing";

const plan = {
  folder: "test-results/quality",
  books: { shop: { label: "Orders", directory: "storybook-static" } },
  scenarios: {
    narrow: { theme: "dark", width: 320, height: 780 },
    wide: { theme: "light", width: 1280, height: 900 },
  },
  log: console.log,
};
const report = await runScorecard(plan);
process.exitCode = report.exitCode;
```

Set `read: true` on the same plan to rebuild the viewer from one complete capture. Reuse that folder in the health collector to see the results in Docs. Keep raw reports local. Witnesses may contain page text and identifiers. The HTML works offline with system colors. Optional `brand`, `note` and trusted `css` let a host supply its title, explain intentional failures and map its own tokens to the `--health-*` variables.

For one targeted input, call `observeKeyboard(page, { storyId, key: "Shift+Tab" })` on a mounted addon story inside a browser suite. The result separates hidden transitions from the final AX06 observation. Use `focusDestination(page)` to read a settled role or tag, including inside open shadow roots, without the addon. See the [Orders assertions](./tests/consumer/check-health.mjs).

## Review an existing preview

These geometry checks also work on a book that has no addon. The browser visits each initial frame without autoplay. Supply the host's BEM slots and known part pairs to distinguish expected component structure from candidates worth inspecting.

```js
import { reviewStories, summarizeRendered } from "@mcp-b/ui-verifier/storybook/testing";

const reports = await reviewStories({
  url: "http://localhost:6006",
  engine: "webkit",
  filter: "Orders",
  scan: { slots: ["list"], parts: ["toggle>thumb"] },
});
const { checked, skipped, errors, anatomy, rows, boundaries } = summarizeRendered(reports);
if (skipped.length || errors.some((error) => error.source === "page")) process.exitCode = 1;
```

Choose `chromium` (default), `firefox` or `webkit` and install the corresponding [Playwright browser](https://playwright.dev/docs/browsers). Each entry gets a fresh browser context. Long WebKit scans restart the browser every 32 stories. Use `launchOptions` for a headed run. The scanner keeps index order even with several workers.

A failed render goes into `skipped` with the first line of the diagnostic. An uncaught exception can happen even when a story paints. The [page error](https://playwright.dev/docs/api/class-page#page-event-page-error) stays with the story and appears in `errors` with its source. In a sandboxed iframe the browser can reject Playwright’s service worker check before page code runs. While blocking workers the scanner also opens one synthetic page per browser process. Only an exact match to the security exception stack from its script-free iframe gets a `bootstrap` entry. The same message from application code still counts as a page error. Leave service workers blocked for local-only reviews. These observations cover the initial frame and settle interval, so use a browser suite for subsequent actions.

The results include class ownership, row heights and padding, and repeated visual boundaries around one child. The scanner visits open shadow roots and reports unreadable stylesheets. Provide a `readySelector` for portal-only stories, a `context.viewport` to pin the display size, or use `page.evaluate(scanRendered, options)` on a page you already control. Treat differences as review leads. Two regions can legitimately have different spacing.

For a build that includes the health page, save a layout review alongside the other evidence. Use the same book ID that you supplied to `collectHealth`.

```js
import { writeFile } from "node:fs/promises";
import { reviewBuild } from "@mcp-b/ui-verifier/storybook/testing";

const sample = await reviewBuild("storybook-static", {
  scan: { slots: ["list"], parts: ["toggle>thumb"] },
});
await writeFile(
  "structure.json",
  JSON.stringify({
    schemaVersion: 2,
    samples: [{ book: "shop", ...sample }],
  }),
);
```

Set `evidence: { folder: "." }` in `collectHealth` to read this file. Include one sample per book and browser. **Overview → Story startup** counts inspected and skipped stories, page errors and setup errors on the current build. **Reuse → Layout** links to the affected stories by browser and shows varying row sizes, nested surfaces and parts inside a different component. Each sample keeps its own build revision. This review blocks external requests and uses light colors and reduced motion. Keep `structure.json` local because it contains error messages. The dashboard projection excludes those messages. Its labels can include DOM IDs and classes, so use synthetic stories and inspect the output before sharing.

## Compare published stories and documentation

A matching story count can hide an outdated label, a duplicate ID or docs that point to yesterday's file. In a project that generates [Storybook 11 manifests](https://storybook.js.org/docs/ai/reference/manifests), build a static preview and run the audit from Node.

```ts
import { auditStorybook } from "@mcp-b/ui-verifier/storybook/docs";

const report = auditStorybook("storybook-static");
for (const problem of report.failures) console.error(problem);
if (report.failures.length) process.exitCode = 1;
```

The audit checks the index against component resources and standalone MDX pages tagged for the manifest. Use `{ stories: "all" }` when every story must appear. Supply `toolsFile` to compare the CLI inventory, including names, descriptions and story ownership. Generate that file from the same checkout with `storybook tools docs list --no-attach --withStoryIds --json --output tools.json`. Missing required files and invalid references throw. A host can inspect the returned entries and apply local policies such as title groups, public imports and prop documentation.

For web components, use `auditElements(packageManifest, servedManifest, report.components)`. It compares full element declarations, checks for conflicting names and verifies the metadata behind Controls. A primary element must refer to a declaration from the package. Composite stories can cover several elements without a primary tag. Use `combineElements` for a single Storybook that serves more than one package.

## Compare Vitest runs

The optional [Vitest 4.1 reporter](https://vitest.dev/api/advanced/reporters.html#ontestrunend) records the completion reason and any unhandled errors alongside Vitest's JSON results. Install Vitest in the host project to use it. A project owns its test files, browser setup and case names. For example, a cart can promise that reset clears the submitted quantity. A control can check that the same assertion detects a deliberately stale entry.

```sh
pnpm exec vitest run cart.test.ts --reporter=@mcp-b/ui-verifier/storybook/quality-reporter --outputFile=cases.json
```

```ts
import {
  requiredCases,
  summarize,
  checkBaseline,
  compareBaseline,
} from "@mcp-b/ui-verifier/storybook/quality";

const cases = requiredCases({
  surfaces: ["cart"],
  environments: [{ id: "reset" }],
  controls: ["stale entry"],
});
// Vitest full names are "cart / reset" and "verifier / stale entry".
checkBaseline(previous, context, cases); // Before starting the browser.
// After running Vitest, read the new report and the process outcome.
const result = summarize(jsonReport, processResult, cases);
const current = { ...context, result };
const { resolved, regressed } = compareBaseline(previous, current, cases);
```

Use a fresh output file for every run. Pass the JSON and the process outcome (`code`, `signal` and `timedOut` from `runCommand` in `/storybook/shards`). Store the result alongside `schemaVersion: 1`, a `verifier` map of file names to content hashes, and an `environment` map with browser, platform and runtime details. Keep product sources outside the verifier hash so fixes can be compared. See the [packed example](./tests/pack.mjs) for a passing, failing and skipped run.

A failed product assertion can be compared. A failed verifier control, missing or skipped case, unexpected assertion, duplicate, timeout or unhandled error makes a run incomplete. Comparison rejects either incomplete run and requires matching verifier and environment data. Review a changed test contract before recording a new baseline.

## Reuse individual tools

| Import under `@mcp-b/ui-verifier`                   | Responsibility                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| package root                                        | Browser-safe policies, rule definitions, reports and finite models                                                       |
| `/react`, `/web`, `/html`, `/service`, `/examples`  | Source adapters, DOM checks, markup checks, fixture validation and TypeScript examples                                   |
| `/storybook/rendered`                               | Inspect a rendered DOM tree and open shadows without connecting to Storybook                                             |
| `/storybook/workbench`                              | Configure the manager and toolbar, reset theme and locale, constrain story widths, detect browser button chrome          |
| `/storybook/docs`                                   | Preserve public imports, verify Storybook and CLI inventories, merge and audit element manifests, check literal examples |
| `/storybook/quality`, `/storybook/quality-reporter` | Collect Vitest completion data, verify a case matrix and compare complete runs                                           |
| `/storybook/shards`                                 | Select CI shards, run bounded commands and retry interrupted workers                                                     |
| `/storybook/testing`                                | Serve builds, scan stories, probe CSS support, run Playwright suites, measure transfers and compare pixels               |
| `/storybook/health`                                 | Collect inventory, fingerprint sources, match run evidence and serve a report                                            |
| `/storybook/dashboard`, `/storybook/health.css`     | Render the report, with optional controls and extra sections supplied by the host                                        |

The host owns its framework configuration, file discovery, token rules, test scenarios, and CI decisions. No host alias or component import is needed by the kit. To move the directory out of this workspace, replace `catalog:` dependency versions with the selected workspace versions and install dependencies. Run `pnpm run build`, `pnpm test` and `pnpm run test:consumer` in that directory. The package's Vite development dependency can use the same stock Vite as the packed example.

## What a result means

| Observation                             | How to opt in                       | Limit of the evidence                                                                                                                                                         |
| --------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RC01 reuse                              | `memo.file` or `check`              | Exhaustive changed/unchanged patterns for supported strict equality comparators. Parent reachability and general behavior are outside this fragment.                          |
| ST08 wrong target                       | `action`                            | A selected pair and its ordered effects. The trace API also supports blocked actions and repeated intent.                                                                     |
| AS01 stale replies                      | `search`                            | Overlap two controlled requests. Deliver B then A. B must stay visible. ArrowDown and Enter must commit B once.                                                               |
| FC01–03 and WR02                        | `quantity` and optionally `model`   | The named single-entry quantity fixture. The finite graph and browser are separate observations.                                                                              |
| EV02, EV04, FC01                        | `commits`                           | One named edit per field during play. Counts, channel order and synchronous form entries are checked separately.                                                              |
| registration, CE01, FC04, SH01 and EV01 | `manifests` and optionally `shadow` | Defined hosts, observed attributes, actual form association, named slots and a configured event. An unobserved conditional slot needs a variant-specific promise.             |
| Layout and accessibility                | Automatic in Storybook              | One viewport, document overflow, visible space for configured kinds of content, reference targets, focused element and selected axe rules. Open shadow roots are inspectable. |
| Requests, API02 and API03               | `service` or `contract`             | Declared schemas, mock data and variant mappings. The deployed service is outside this evidence.                                                                              |
| HTML01, CS01 and Oxlint                 | `html`                              | Literal markup, declared elements, token references and imported diagnostics.                                                                                                 |
| Public TypeScript examples              | `checkExamples` from `/examples`    | Type checking extracted examples with inferred public imports. No execution.                                                                                                  |
| Performance                             | profiling adapter                   | Matched local production and profiling builds. Raw measurements stay separate from correctness checks.                                                                        |

### Formula and model

`check` reads TSX through TypeScript and resolves lexical bindings to an actual React import. It never executes the component. Use one top-level memo with inline synchronous functions, required flat props, direct native JSX bindings and strict comparisons between corresponding props. Comparators can combine `===` and `!==` with `&&` and `||`. The first supported fragment has a 16-prop ceiling. The witness minimizes changed props and uses declaration order to break ties. A comparator that never reuses has a vacuous implication. See [React's comparator caveat](https://react.dev/reference/react/memo#specifying-a-custom-comparison-function).

`--inputs` requires all destructured inputs to be preserved and makes no claim about specific JSX uses. It is an explicit second scope. Unsupported syntax produces an unknown with a reason. Invalid TSX is an error. The single-rule output is deterministic. Full browser reports add run identity, rule versions, effective policy, input revision and environment.

`quantity/single-0-2@1.0.0` starts enabled with quantity and stored value zero. A bounded increment or decrement, reset, disable and enable determine the graph. The model uses a supplied transition function, visits reachable states breadth first and records the shortest breaking action sequence. Completeness is scoped to the supplied state and transitions. The fixed example visits six states and 30 edges. The DOM driver uses a real fieldset, the visible input, disabled state and `FormData.getAll`. It tests the effect of re-enabling, entry multiplicity and resets independently. A passing graph cannot clear a browser failure. See [form-associated custom elements](https://html.spec.whatwg.org/multipage/custom-elements.html#form-associated-custom-elements).

A `commits` target supplies a form selector, separate streams such as `[["input","change"],["shop-input","shop-change"]]` and `fields` keyed by control name. Each field has expected `entries` and may declare its own streams. Use unique named controls and one edit per field. The listener compares entries synchronously and again after play. It records the event name, count and match result. Actual submitted data and file names are discarded. The test does not simulate a backend.

### Policy and CI

Import `recommended` and `resolvePolicy` from `@mcp-b/ui-verifier`. A preset can extend other presets, supply versioned definitions and set severity, budgets and targets. The Sigvelo entry prepends its locked defaults to a project preset. A target can add another `policy`. Compose intermediate organization or component layers through `extends`. Registering a definition describes the requirement. Its adapter still has to supply evidence.

Locks survive extension order. A smaller maximum or a larger minimum is stricter. The resolver rejects cycles, conflicting definitions, missing dependencies and attempts to drop required targets or disable a locked adapter. An exception needs `ruleId`, `owner`, `reason`, one exact `scope` and `expires` in YYYY-MM-DD format. Expiry is checked at resolution and when the report is created. Inspect `policy.layers`, `policy.rules[id].origins`, `exceptions` and `policyRevision`. Only trusted code may supply a preset module or a transition function.

| Exit | Decision                                                       |
| ---- | -------------------------------------------------------------- |
| 3    | A run or input errored.                                        |
| 1    | At least one required, unexcepted check failed.                |
| 2    | Required evidence remains unknown.                             |
| 0    | No blocking result. Advisory failures and unknowns may remain. |

Errors take precedence, then failures, then unknowns. The detailed report retains every outcome. `not_applicable` and exceptions add no passing evidence. CV01 compares promised story IDs against the full built index, independently of an individual filtered replay. The panel matches story ID, input revision and run ID. It discards stale replies on edits, control changes and cancellation. The public `summarizeStories` function takes a single scenario and rejects duplicate IDs.

### Check a proposed repair

Use [`createRepairReview`](./src/repair.ts) from the package root to evaluate changes against fixed observations and independent negative controls. Supply the baseline, the names of every deliberately broken variant that must be caught and a callback that checks for a stop request. Call `review.guard()` before an edit and `review.record(observed)` after the checks. The [tests](./tests/repair.test.mjs) show accepted, stalled and rejected changes.

The host supplies the protected revision, executes trusted checks and controls which edits are allowed. The reviewer closes on a changed revision, lost evidence, a missing negative control, an inconclusive result, a regression or an operator stop. Two stalled attempts or three unsuccessful attempts end the trial. An accepted result means the specified checks passed. It grants no authority to merge or publish.

### Static artifacts and service data

```sh
pnpm exec verify-ui html checkout.html --manifest custom-elements.json --tokens tokens.css --json
pnpm exec verify-ui contract approval.contract.json --fixtures approval.fixtures.json --json
```

Repeat `--manifest` for inherited declarations and `--tokens` for additional local CSS. Reuse machine-readable lint output through `--oxlint report.json`. Pass `--preset` a trusted module exporting a default preset for local rules. Dynamic template expressions, unavailable interfaces and incomplete static inputs remain outside the validated scope. The [Custom Elements Manifest](https://github.com/webcomponents/custom-elements-manifest) is a declaration. Browser checks independently exercise registered elements.

Use `checkService`, `captureHttp` and the fixture schema in `examples/` for local callbacks and controlled Request/Response exchanges. A newly legal unmapped variant produces a candidate fixture. Only an explicit mapping or approved fallback closes the gap. Storybook fixtures cannot verify deployed authorization.

Automated accessibility checks leave manual review work. See [WAI guidance on evaluation tools](https://www.w3.org/WAI/test-evaluate/tools/selecting/).
