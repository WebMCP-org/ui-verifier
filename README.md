# UI Verifier

UI Verifier is a Storybook addon and CLI for React and custom elements. Check which record a button changes, what a form submits and how components fit together. Replay the same checks in CI.

[Demo](#try-orders) · [Install](#add-it-to-your-project) · [Dashboard](#design-system-health) · [Lean proofs](docs/proofs.md)

**The user selects invoice 1043. The button approves 1042.** The story’s `play` function completes successfully. The browser check (`ST08`) catches the wrong ID in the callback log. The source check (`RC01`) shows how React can reuse a handler that still holds the previous `invoiceId`.

![Invoice 1043 is selected, the approval log shows 1042, and the UI Verifier panel flags both the action and the stale handler.](.github/media/invoice-original.png)

<details>
<summary>See the one-line fix and the passing story</summary>

Both invoices have the same payee. Adding `invoiceId` to the button’s `memo` comparison forces React to refresh `onClick` when only the ID changes.

```diff
  (before, after) =>
+   before.invoiceId === after.invoiceId &&
    before.payee === after.payee &&
    before.pending === after.pending &&
    before.onApprove === after.onApprove,
```

![The repaired story approves 1043. All 12 checks pass, including the callback and memo checks.](.github/media/invoice-repaired.png)

[Configure this check for your own story](docs/storybook.md) · [Check a recorded callback log](docs/contracts.md#check-which-record-an-action-affects)

</details>

## Try Orders

Increment the quantity and reset it. Both counters show **0**. **Original** submits **1** and **Repaired** submits **0**.

You need Node 24.11+, pnpm 11.9 and read access to this repo. Download and unzip **ui-verifier-preview** from a successful [Verify run on main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush), or [use the GitHub CLI](https://github.com/WebMCP-org/ui-verifier/blob/main/examples/README.md#get-the-demo). Start in the folder containing `ui-verifier.tgz`.

```sh
shasum -a 256 -c ui-verifier.tgz.sha256
cd orders
pnpm install --frozen-lockfile --ignore-scripts
pnpm run dev
```

Open [Order → Original](http://localhost:6006/?path=/story/order--original&addonPanel=mcp-b%2Fui-verifier%2Fpanel) and expand **FC01** in **UI Verifier**. Compare **Expected** with **Observed**. Switch to [Repaired](http://localhost:6006/?path=/story/order--repaired&addonPanel=mcp-b%2Fui-verifier%2Fpanel) and replay the check.

<details>
<summary>Inspect the form entries and reproduce the failure from the CLI</summary>

![The FC01 result shows increment followed by reset. The visible value is zero, but the form entry is one.](.github/media/orders-reset.png)

In a second terminal, open `orders/` and build the React stories once. The original replay exits `1` for the deliberate failure. The repaired replay exits `0`.

```sh
pnpm exec playwright install chromium
pnpm run build:react
pnpm exec verify-ui stories build-react --story order--original --json
pnpm exec verify-ui stories build-react --story order--repaired --json
```

With Lean 4.37.1 installed, [run `pnpm run prove`](https://github.com/WebMCP-org/ui-verifier/blob/main/examples/README.md#replay-the-model-with-lean) in `orders/`. Lean checks the `increment → reset` counterexample and proves that the repaired model keeps both values equal after every finite sequence of actions.

</details>

Run `pnpm run dev:native` for the [custom element version](http://localhost:6007/?path=/story/order--original&addonPanel=mcp-b%2Fui-verifier%2Fpanel). If a port is busy, [choose another port](https://github.com/WebMCP-org/ui-verifier/blob/main/examples/README.md#open-storybook) and use the URL Storybook prints.

## Add it to your project

`@mcp-b/ui-verifier` is private. Copy the install command from a successful [main build](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush). It verifies the tarball and installs it from a directory named for its checksum. [Commit the tarball, manifest and lockfile together](https://github.com/WebMCP-org/ui-verifier/blob/main/DISTRIBUTION.md).

For Storybook 11.1 with Vite, add `"@mcp-b/ui-verifier/storybook"` to `addons` in `.storybook/main.ts`. If you use `definePreview`, also [register the preview addon](docs/storybook.md). Use safe fixtures and declare the selectors and expected behavior for interactions. The verifier will activate the controls.

For CI, install Playwright and point the CLI at a trusted build. Replace `order--repaired` with a story ID from `storybook-static/index.json`.

```sh
pnpm add -D playwright@1.61.1
pnpm exec playwright install chromium
pnpm exec storybook build
pnpm exec verify-ui stories storybook-static --story order--repaired --json
```

The CLI exits `0` when your [policy](docs/evidence.md#policy-and-ci) finds no blockers. A required check that fails returns `1`, missing required evidence returns `2`, and a run or input error returns `3`.

## Design system health

[Add a Storybook Docs page](docs/health.md) to see which components need attention. In the React and Lit example below, select a ring to see the underlying checks or open a component to inspect its stories and layout flags. A failed check appears above the charts.

In **Styles → Unobserved**, expand a token to see which other definitions still depend on it. A missing component reference can hide a whole chain of related tokens. [Trace the source lines](docs/health.md) before removing any of them.

![Three rings summarize browser tests, layout rules and token usage above a searchable breakdown by component.](.github/media/health-overview.png)

Use your own chart library with [the dashboard hooks](docs/health.md#use-your-own-charts). The [component results helper](docs/health.md#show-component-results) separates authored interaction steps from tests with recorded outcomes.

## What each check covers

| Question                                                   | Evidence                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Did the click affect the selected record exactly once?     | [Ordered callback or navigation log](docs/contracts.md#check-which-record-an-action-affects) |
| Is each part in the right parent and slot?                 | [Supported JSX branches and the mounted DOM](docs/contracts.md#check-how-parts-fit-together) |
| Does every modeled reset keep display and storage in sync? | [Optional Lean 4 proofs](docs/proofs.md) over the captured transition table                  |
| Can someone reach the control with a keyboard?             | [Browser suites](docs/browser.md) for the scenarios you run                                  |
| Do examples match declared elements and tokens?            | [HTML and manifest checks](docs/health.md#inspect-html-examples)                             |
| Would a broken variant fail for the right reason?          | [Calibrate your checks](docs/calibration.md) on valid and deliberately broken variants       |
| Can the first reported defect hide another?                | [Replay pairs and check diagnosis](docs/studies.md#catch-a-second-defect)                    |
| Which stories can our measurements distinguish?            | [Compare repeated captures](docs/studies.md#try-it-on-a-small-selection)                     |
| Which stories or tests dropped out of CI?                  | [Preview comparisons and Vitest reports](docs/reports.md)                                    |

[Source, HTML and service checks](docs/evidence.md) can run without a browser. Lean verifies the encoded model. Browser findings cover the interactions observed. Unsupported syntax or missing evidence can produce `unknown`.

## Working on the verifier

Use [Vite+](https://viteplus.dev/guide/global-cli) and the pnpm version in [package.json](package.json). To build the runnable demo from a checkout, run the [packed consumer check](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/pack.mjs).

```sh
vp install --frozen-lockfile --ignore-scripts
vp exec playwright install chromium
vp run test:consumer
```

The verified tarball and Orders demo appear in `artifacts/`. See [development](docs/development.md) for focused checks and [distribution](https://github.com/WebMCP-org/ui-verifier/blob/main/DISTRIBUTION.md) for upgrades.

[MIT license](LICENSE)
