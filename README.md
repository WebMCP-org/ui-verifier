# UI Verifier

UI Verifier is a Storybook addon and CLI for React and custom elements. Check which record a button changes, what a form submits and how components fit together. Replay the same checks in CI.

[Install in Storybook](docs/integration.md) · [Download demo](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.19.1/ui-verifier-demo.zip) · [Dashboard](#design-system-health) · [Lean proofs](docs/proofs.md) · [Releases](https://github.com/WebMCP-org/ui-verifier/releases)

**The user selects invoice 1043. The button approves 1042.** The story’s `play` function completes successfully. The browser check (`ST08`) catches the wrong ID in the callback log. The source check (`RC01`) shows how React can reuse a handler that still holds the previous `invoiceId`.

![Invoice 1043 is selected, the approval log shows 1042, and the UI Verifier panel flags both the action and the stale handler.](https://raw.githubusercontent.com/WebMCP-org/ui-verifier/main/.github/media/invoice-original.png)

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

![The repaired story approves 1043. All 12 checks pass, including the callback and memo checks.](https://raw.githubusercontent.com/WebMCP-org/ui-verifier/main/.github/media/invoice-repaired.png)

[Reproduce the wrong approval in your Storybook](docs/integration.md) · [Check a recorded callback log](docs/contracts.md#check-which-record-an-action-affects)

</details>

## Try Orders

Increment the quantity and reset it. Both counters show **0**. **Original** submits **1** and **Repaired** submits **0**.

Use Node 24.11+ and pnpm 11.9.0. [Download the demo ZIP](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.19.1/ui-verifier-demo.zip), extract it into a new directory and open that directory in your terminal. The [release](https://github.com/WebMCP-org/ui-verifier/releases/tag/v0.19.1) includes checksums. You can run the example without a GitHub account.

```sh
shasum -a 256 -c ui-verifier.tgz.sha256
cd orders
pnpm install --frozen-lockfile --ignore-scripts
pnpm run dev
```

Open [Order → Original](http://localhost:6006/?path=/story/order--original&addonPanel=mcp-b%2Fui-verifier%2Fpanel) and expand **FC01** in **UI Verifier**. Compare **Expected** with **Observed**. Switch to [Repaired](http://localhost:6006/?path=/story/order--repaired&addonPanel=mcp-b%2Fui-verifier%2Fpanel) and replay the check.

<details>
<summary>Inspect the form entries and reproduce the failure from the CLI</summary>

![The FC01 result shows increment followed by reset. The visible value is zero, but the form entry is one.](https://raw.githubusercontent.com/WebMCP-org/ui-verifier/main/.github/media/orders-reset.png)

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

**[Watch a repair get rejected](docs/evidence.md#watch-a-repair-get-rejected).** In the current CI preview, a small search tries to fix two broken form updates. Its first edit works for 1 → 0 and fails for 2 → 1. Inspect the counterexample, the corrected settings and the optional Lean certificates.

## Add it to your project

Follow the [integration guide](docs/integration.md) to install the verified tarball, register the addon and exercise a working and broken invoice approval. It includes a CI command, expected results and how to adapt the check to your own story.

| If you want to…                                          | Start here                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------- |
| Check a React or custom element story                    | [Storybook 11.1 with Vite](docs/storybook.md)                 |
| Run the same check on a static build                     | [CLI and exit codes](docs/integration.md#run-the-check-in-ci) |
| Check source, HTML or service fixtures without Storybook | [CLI and policy](docs/evidence.md)                            |
| Bring existing tests into the dashboard                  | [Vitest 5 reports](docs/reports.md)                           |

Use local fixtures. A configured check can click buttons or reset a form. [Review the data your build exposes](https://github.com/WebMCP-org/ui-verifier/blob/main/SECURITY.md) before sharing it.

## Design system health

[Add a Storybook Docs page](docs/health.md) to see which components need attention. In the React and Lit example below, select a ring to see the underlying checks or open a component to inspect its stories and layout flags. A failed check appears above the charts.

In **Styles → Unobserved**, expand a token to see which other definitions still depend on it. A missing component reference can hide a whole chain of related tokens. [Trace the source lines](docs/health.md) before removing any of them.

![Three rings summarize browser tests, layout rules and token usage above a searchable breakdown by component.](https://raw.githubusercontent.com/WebMCP-org/ui-verifier/main/.github/media/health-overview.png)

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

[Contribute](docs/development.md) · [Report a vulnerability](https://github.com/WebMCP-org/ui-verifier/blob/main/SECURITY.md) · [MIT license](LICENSE)
