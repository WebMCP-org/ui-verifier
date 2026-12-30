# Scorecards, review and CI

[UI Verifier](../README.md)

## Save a searchable report

A full scan writes a raw JSON file for each viewport and book. Open `current-scorecard.html` in the output folder to filter failures, unknowns and errors, inspect the witness or copy a replay command.

```js
import { runScorecard } from "@mcp-b/ui-verifier/runner/scorecard";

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

### Check a smaller set of stories

To rerun a family of stories, pass a story ID substring and a separate filename prefix. The scorer still checks that every selected story is present. A later replay must use the same filter and cover the matching IDs in the current index.

```js
const focused = { ...plan, filter: "order--", prefix: "orders" };
const report = await runScorecard(focused);
process.exitCode = report.exitCode;
```

Set `evidence.focusedScorecard` to `"orders-scorecard.json"` in `collectHealth`. The dashboard prefers the full scan for this revision. It uses the smaller scan when the full scan is missing or out of date. A focused scan never replaces `current-scorecard.json`.

Run [the AX07 activation audit](browser.md#check-focus-after-a-key-press) to check what happens when pressing a control makes it disappear or opens a popup. Use a static build with disposable fixtures.

For one targeted input, call `observeKeyboard(page, { storyId, key: "Shift+Tab" })` on a mounted addon story inside a browser suite. The result separates hidden transitions from the final AX06 observation. Use `focusDestination(page)` to read a settled role or tag, including inside open shadow roots, without the addon. See the [Orders assertions](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/check-health.mjs).

## Review an existing preview

These geometry checks also work on a book that has no addon. The browser visits each initial frame without autoplay. Supply the host's BEM slots and known part pairs to distinguish expected component structure from candidates worth inspecting.

```js
import { reviewStories, summarizeRendered } from "@mcp-b/ui-verifier/runner/review";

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
import { reviewBuild } from "@mcp-b/ui-verifier/runner/review";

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
import { auditStorybook } from "@mcp-b/ui-verifier/docs";

const report = auditStorybook("storybook-static");
for (const problem of report.failures) console.error(problem);
if (report.failures.length) process.exitCode = 1;
```

The audit checks the index against component resources and standalone MDX pages tagged for the manifest. Use `{ stories: "all" }` when every story must appear. Supply `toolsFile` to compare the CLI inventory, including names, descriptions and story ownership. Generate that file from the same checkout with `storybook tools docs list --no-attach --withStoryIds --json --output tools.json`. Missing required files and invalid references throw. A host can inspect the returned entries and apply local policies such as title groups, public imports and prop documentation.

For web components, use `auditElements(packageManifest, servedManifest, report.components)`. It compares full element declarations, checks for conflicting names and verifies the metadata behind Controls. A primary element must refer to a declaration from the package. Composite stories can cover several elements without a primary tag. Use `combineElements` for a single Storybook that serves more than one package.

## Compare Vitest runs

Install Vitest 5.1.2 or later in the 5.x series to use the optional quality reporter. Set a unique `--outputFile` for each run. The reporter adds the [run completion reason and unhandled errors](https://vitest.dev/api/advanced/reporters.html#ontestrunend) to Vitest's JSON assertion results and excludes custom test metadata. A project owns its test files, browser setup and case names. For example, a cart can promise that reset clears the submitted quantity. A control can check that the same assertion detects a deliberately stale entry.

```sh
pnpm exec vitest run cart.test.ts --reporter=@mcp-b/ui-verifier/vitest/reporter --outputFile=cases.json
```

```ts
import {
  requiredCases,
  summarize,
  checkBaseline,
  compareBaseline,
} from "@mcp-b/ui-verifier/vitest/results";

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

Use a fresh output file for every run. Pass the JSON and the process outcome (`code`, `signal` and `timedOut` from `runCommand` in `/vitest/shards`). Store the result alongside `schemaVersion: 1`, a `verifier` map of file names to content hashes, and an `environment` map with browser, platform and runtime details. Keep product sources outside the verifier hash so fixes can be compared. See the [packed example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/pack.mjs) for passing, failing and skipped runs and a run with an unhandled rejection.

A failed product assertion can be compared. A failed verifier control, missing or skipped case, unexpected assertion, duplicate, timeout or unhandled error makes a run incomplete. Comparison rejects either incomplete run and requires matching verifier and environment data. Review a changed test contract before recording a new baseline.
