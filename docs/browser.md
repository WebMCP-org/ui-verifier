# Browser suites and delivery measurements

[UI Verifier](../README.md)

## Add a browser suite

Use the [matrix runner](https://github.com/WebMCP-org/ui-verifier/blob/main/src/runner/matrix.ts) for product-specific actions. It serves builds on loopback, creates a context for each suite and browser, and records a result for each check. Comparisons use strict deep equality. Pass only non-sensitive observations. The report can include labels, expected and observed values.

```js
import { runBrowserMatrix } from "@mcp-b/ui-verifier/runner/matrix";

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

Suites run one at a time by default. Set `concurrency: 2` for independent headless suites. Headed windows share a pointer and keyboard focus, so those suites always run in series. Each gets its own browser context. Headless Firefox launches a separate browser per worker because a drag can capture another page’s pointer in a shared process. Workers reuse their browser across suites. Budget memory for one Firefox process per concurrent suite. Completed suites appear in selection order even if they finish out of order. A partially executed suite stays missing in the saved report.

Omit `engines` to run Chromium, Firefox and WebKit. Use `launchOptions(engine)` for [Playwright launch settings](https://playwright.dev/docs/api/class-browsertype#browser-type-launch) shared by all suites on that engine. Use `context(engine, suite)` for page settings such as touch input or locale. The [packed example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/check-health.mjs) also uses the standalone preview server, inventory and scorecard.

### Split slow suites across jobs

Read `report.timings` after a matrix run. Each entry contains `browser`, `suite` and `durationMs`. It measures a single suite from opening its browser context through cleanup. A worker can overlap another, so use CI start and finish times for the overall wait. A suite that never started has no duration.

Use a recent successful run to estimate the cost of each suite. Share the same estimates and suite list across workers. This example starts with four suites and two workers. Use the first group on one worker and the second on the other.

```js
import { shardSuites } from "@mcp-b/ui-verifier/runner/shards";

const names = ["checkout", "filters", "cart", "search"];
const milliseconds = { checkout: 9000, filters: 1000, cart: 4000, search: 4000 };
const groups = shardSuites(names, 2, (name) => milliseconds[name] ?? 1000);
// [["checkout"], ["cart", "search", "filters"]]
```

Pass one group as `selected` to `runBrowserMatrix`. Use distinct output files and include them all in [the health report](health.md). The splitter places the longest remaining suite with the least loaded group. Ties use the suite name, so registration order cannot change which worker owns a test. Estimates must be finite and nonnegative. Call the splitter separately for browsers with different performance profiles.

### Check focus after a key press

A **Next** button may disable itself at the last step. A clean screenshot and an accessible name tell you little about where the keyboard went. Try one story in a **trusted, disposable static build** with local fixtures. The command activates real controls. It runs in a fresh Chromium context per press, blocks service workers and WebSockets, and restricts browser requests to the local preview.

```sh
pnpm exec verify-ui focus storybook-static --story order--repaired
pnpm exec verify-ui focus storybook-static --sample-variants --workers 6 --json > focus.json
pnpm exec verify-ui focus storybook-static --story order--repaired --control 2
```

**AX07** focuses each eligible control, sends Enter, and checks the settled destination through open shadow roots. A drop to the document body, a hidden subtree or a disabled element fails. Moving to a visible heading or the next editor is fine. For a newly opened dialog, menu, popup listbox or popover, Escape must close it and restore focus. A frame change, an empty focused menu, an ambiguous popup or a missing opener can require review. See [keyboard focus persistence](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/#discernibleandpredictablekeyboardfocus) and [dialog return targets](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

- Some controls fire a click just from [receiving focus](https://www.w3.org/WAI/WCAG22/Understanding/on-focus.html). If AX07 observes a click on the target during focus, it skips the key to avoid repeating the action. Lost focus still fails. Otherwise the result needs review. The witness records `clickBeforeKey` and the focus destination.
- Discovery covers visible, enabled tab stops such as buttons, summaries, tabs, menu items, tree items, comboboxes and popup triggers. Use `--selector 'button.next'` to choose candidates. Ordinary links and text fields are outside the default list. A pass covers focus persistence only. Test Tab order, action effects and keyboard reachability separately.
- The default is the initial frame, dark theme, 320 × 780. Discovery allows a paint for mount effects. For an asynchronous initial state, wait for it in a [play function](https://storybook.js.org/docs/writing-stories/play-function) and use `--played` with the addon. A failed Storybook reporter stops the replay before activation. Use `--key Space` for a Space action or `--no-escape` for a specific story that requires an explicit decision. The first sample is after 250 ms. A lost destination or a closing popup gets up to one second in total to settle. Set `--settle-ms` for a slower transition.
- If a date or clock in a control's label changes between mounts, use `--fixed-time 2026-06-01T12:00:00Z` or `fixedTime: new Date("2026-06-01T12:00:00Z")` in Node. The [Playwright clock](https://playwright.dev/docs/clock) fixes the page's wall time while timers run. The report records the instant. Leave it unset for interactions that rely on elapsed wall time.
- A [tooltip](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/) on the focused control inside a popup can take the first Escape. AX07 sends a second Escape only when the associated tooltip disappeared, the original popup stayed open and the same control kept focus. Both key presses appear in the report. An ignored Escape still fails.
- To save results for Health, use `--book shop --json > focus.json` with your book ID. The runner checks the static build's story IDs against `health.json` and records the book and revision. Leave off `--book` on Storybooks without Health.
- The report counts checked and skipped controls separately. A required failure exits 1, inconclusive evidence exits 2 and a runner or story error exits 3. An entirely empty selection of controls is inconclusive. Findings include the story ID and position. Labels, selectors, URLs and page content stay out of the evidence.

#### Check client-side links

A profile can load the right data while the keyboard stays behind. If an app replaces the link that opened the profile, the next Tab may return to the site navigation. A default focus scan skips ordinary links.

Use a trusted local fixture where the router stays in the preview and every action is safe to repeat. Replace `inbox--ready` with its story ID. For a story that uses the addon, `--played` lets its play function open the screen first.

```sh
pnpm exec verify-ui focus storybook-static --story inbox--ready --played --selector 'a[href]' --width 390 --height 844
```

The selector **replaces** the default control list. Keep the two scans separate. Restrict the selector if some links open external sites or perform writes. To reproduce a finding, keep the same selector, story and viewport and add `--control` with the reported position.

A pass means the key left usable focus. In the story, also assert that the right record opened, the [intended heading or main area received focus](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/examples/menubar-navigation/), and Tab reaches the expected action. A full document change needs a destination check in the app. Test Back there too.

#### Check the result of an action

If the CLI reports a blocked script while checking control 2, replay that control on the same build. Check the resulting content, including error messages. For example, a button can open a dialog and return focus correctly while a provider script fails. In that case, supply the provider through a local fixture and assert the expected response in the story.

In JSON, `finding.witness.blockedRequests` and `finding.witness.blockedResourceTypes` appear when requests were blocked during that control check. A background task can run at the same time. Use the [story totals](storybook.md#inspect-blocked-requests) for the whole run, including initial loads. Each control gets a fresh mount, so one missing asset can appear many times.

#### Choose how much to check

Two stories can both have a **Next** button. On the last page it might disappear when activated. Choose how much of that variation to exercise.

| CLI                 | `scanFocus` option   | What gets checked                                                                                                                  |
| ------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| No sampling flag    | `sample: false`      | Every eligible control in the selected stories. This is the default.                                                               |
| `--sample`          | `sample: true`       | The first occurrence of each control signature per Storybook title. A story with only repeated controls gets no presses.           |
| `--sample-variants` | `sample: "variants"` | The same first occurrences, plus one repeated control in each story that has any. Every story with eligible controls gets a check. |
| `--control 2`       | `control: 2`         | Only the second eligible control in a single story. Use this to replay a finding.                                                  |

Sampling processes stories in ID order. A signature includes the tag, type, role, popup state and label or text, with a position fallback. The wider sample uses the story ID to pick one repeat. The choice is stable across worker counts given the same controls and story selection. Changing the filter can change which occurrences count as repeats.

The runner loads each story to discover its controls and can use that first load for one check. Each additional check needs a fresh mount. Both sampling modes can miss differences. For a failure, replay the **one-based** position with the original viewport, theme and selector, then check the affected story without sampling.

When your workflow replaces the opener, pass the [intended return control](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/#keyboard-interaction) in a Playwright suite. This also works with your own fixtures and browser context. A custom `settle(key)` callback can wait for an application signal after each key.

```js
import { checkPressFocus } from "@mcp-b/ui-verifier/runner/keyboard";

const result = await checkPressFocus(page.getByRole("button", { name: "Add row" }), {
  returnTo: page.getByRole("button", { name: "Edit new row" }),
});
if (result.outcome !== "pass") throw new Error(result.summary);
```

Call `scanFocus("storybook-static", { story: ["order--repaired"], control: 2 })` from the same module to get the CLI reports in Node. This audit is opt-in. The standard `stories` command never presses every control.

### Check a required control before input

An automated tap can scroll a clipped control into view. In a Playwright suite, sample its position first. This also works on a page without the addon.

```js
import { checkReachability } from "@mcp-b/ui-verifier/browser/controls";

const save = page.getByRole("button", { name: "Save" });
const result = await save.evaluate(checkReachability);
if (result.outcome !== "pass") throw new Error(result.reason);
await save.click();
```

In a story's play function, call `await checkReachability(button, panel)` with the actual elements to require containment in a particular panel. The check allows one CSS pixel of rounding, includes ancestor clipping and follows center hits through slots and shadow hosts. It returns `unknown` if a shadow host could intercept the press through generated content and the browser omits that host from its inner hit stack. Check the actual action result separately.

### Require a particular form owner

A composer inside a checkout can intercept submission and still put its textarea in a second form. In a story, pass the field and the expected form to `checkFormOwner(field, checkout)`. In a Playwright suite, keep both elements in the same frame.

```js
import { checkFormOwner } from "@mcp-b/ui-verifier/browser/controls";

const checkout = await page.getByRole("form", { name: "Checkout" }).elementHandle();
try {
  const field = page.getByRole("textbox", { name: "Message" });
  const result = await field.evaluate(checkFormOwner, checkout);
  if (result.outcome !== "pass") throw new Error(result.reason);
} finally {
  await checkout.dispose();
}
```

The check reads the native owner and the form's control collection. An explicit `form` attribute can associate a control outside the form. Image inputs expose only the owner. Unsupported elements return `unknown`. For custom elements with a declared form contract see [FC04](evidence.md). Test submission and payload separately.

For controls that use a single CSS outline, capture the resting control or wrapper just before moving keyboard focus to it.

```js
import { captureOutline, checkKeyboardOutline } from "@mcp-b/ui-verifier/browser/controls";

const before = captureOutline(wrapper);
await userEvent.tab();
const focus = checkKeyboardOutline(input, before, wrapper);
if (focus.outcome !== "pass") throw new Error(focus.reason);
```

Omit the third argument when the control paints its own outline. These checks measure focus, outline style, width and color. Use visual review for contrast against the surrounding pixels.

### Measure contrast on a selected row

A color that works on a plain page can be hard to read once a translucent selection sits underneath it. Measure each state with its actual layers, starting at the back. Use resolved colors from `getComputedStyle`. This example assumes the list is opaque and the text has no separate fill.

```js
import { contrastRatios } from "@mcp-b/ui-verifier/browser/contrast";

const sample = await page.getByRole("option", { selected: true }).evaluate((row) => ({
  foreground: getComputedStyle(row).color,
  backgrounds: [
    getComputedStyle(row.closest('[role="listbox"]')).backgroundColor,
    getComputedStyle(row).backgroundColor,
  ],
}));
const [ratio] = await page.evaluate(contrastRatios, [sample]);
check("Selected item text has 4.5:1 contrast", ratio >= 4.5, true, { ratio });
```

You can also call `contrastRatios(samples)` directly in the browser. The function paints flat colors on a shared sRGB canvas, including foreground alpha. It returns [WCAG contrast ratios](https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio) in order and throws if a color cannot be resolved or the combined background is translucent. Compare the full value with the [text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) or [non-text](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) threshold before rounding.

Inspect images, gradients, group opacity, filters, shadows and overlapping content separately. A flat-color check covers the supplied samples only. It leaves automated accessibility findings open.

### Check which CSS a browser accepts

For a suite that checks source alongside an installed preview, compare `revisions.shop` from the suite context with the source revision from your health report. Rebuild when they differ. Pass the same files to the [CSS probe](https://github.com/WebMCP-org/ui-verifier/blob/main/src/runner/css-support.ts).

```js
import { checkStyleSupport } from "@mcp-b/ui-verifier/runner/css-support";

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
import { serveAssets, measureAssets, changedPixels } from "@mcp-b/ui-verifier/runner/delivery";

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

The loopback server gzips responses and caches assets with immutable URLs. HTML always reloads. Give concurrent trials separate servers. `js` and `css` count compressed body bytes that the server sent. `transfer` comes from browser resource timing and includes headers. The result also includes cache hits, linked stylesheets, layer names and horizontal overflow. Compare screenshots at equal dimensions. A different size needs its own review. The [independent consumer](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/check-health.mjs) covers both paths.

### Open shadow roots

The browser checks in `@mcp-b/ui-verifier/web` follow slotted content and component hosts when looking for hidden ancestors and a narrow container that clips a live message. A disabled fieldset excludes its fields from the text-entry check. Structural locations use `::shadow` to mark each open boundary and omit page text, IDs and input values. The paths are diagnostic descriptions. Query each root separately to find a node.

Local ID references stay in the tree that declares them. Closed roots and the contents of a focused iframe require their own checks. A layout measurement describes one rendered viewport.
