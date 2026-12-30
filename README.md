# UI Verifier

A Storybook addon and CLI for checking what a UI actually does. Select invoice **1043**, click **Approve**, and the callback receives **1042**. UI Verifier shows both IDs in Storybook and fails the same check in CI.

[Install guide](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/integration.md) · [Download the demo](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.21.0/ui-verifier-demo.zip) · [Design system health](#design-system-health) · [Releases](https://github.com/WebMCP-org/ui-verifier/releases)

## Add to Storybook

Use Node **24.11+** and Storybook **11.1** with Vite. The examples cover React and native custom elements.

```sh
npm install --save-dev @mcp-b/ui-verifier
```

Append `"@mcp-b/ui-verifier/storybook"` to `addons` in `.storybook/main.ts`. If you use `definePreview`, also [register the CSF 4 preview addon](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/storybook.md#add-to-an-existing-storybook). Restart Storybook, open a story and select **UI Verifier**.

Start with a local fixture. Some checks click controls and submit forms. For the invoice check, [give the verifier the selection, button and callback log](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/integration.md#register-the-addon). The guide includes a broken story and a passing one.

![Invoice 1043 is selected, the log records 1042 and the panel shows the failed callback check.](https://raw.githubusercontent.com/WebMCP-org/ui-verifier/v0.21.0/.github/media/invoice-original.png)

### Replay a story in CI

Install Playwright for browser checks. Build Storybook with the addon enabled, then run the passing story from the guide or substitute your own story ID.

```sh
npm install --save-dev playwright@1.61.1
npx playwright install chromium
npx storybook build -o storybook-static
npx verify-ui stories storybook-static --story billing-approval--review --json
```

Change `review` to `stale` to see **ST08** fail. The CLI [exits with 1](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/integration.md#run-the-check-in-ci) when it catches the wrong approval. Missing evidence can produce `unknown` instead of a pass.

## Try Orders

[Download and extract the demo](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.21.0/ui-verifier-demo.zip). In the extracted folder, use pnpm **11.9.0**.

```sh
shasum -a 256 -c ui-verifier.tgz.sha256
cd orders
pnpm install --frozen-lockfile --ignore-scripts
pnpm run dev
```

Open [Order → Original](http://localhost:6006/?path=/story/order--original&addonPanel=mcp-b%2Fui-verifier%2Fpanel) and expand **FC01**. After reset the counter displays **0**, but the form submits **1**. Switch to **Repaired** to see both values return to **0**.

[Run the repair exercise](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/evidence.md#watch-a-repair-get-rejected) to see why always writing zero passes the first example and fails the next. Browser checks cover the interactions you replay. Optional [Lean proofs](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/proofs.md) cover the encoded model.

## Check a whole screen

Two versions of order review end with identical pixels and accessibility trees. One hides shipping options while the invoice loads. The [screen example and agent skills](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/screens.md) show how to catch the delay, detect a replaced editor and check that a double click triggers one approval.

[Check the order summary while it loads](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/screens.md#check-composition-during-an-interaction). A misplaced loading indicator can disappear by the time the story finishes. Return Visit checks which section owns the invoice before and after the reply.

[Check an unrelated update](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/rendering.md) while editing a delivery note. Both versions keep the user's draft. The profiling example shows which one also updates the editor when the price changes.

Use `npx verify-ui focus --help` for keyboard checks. [Check client-side links](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/browser.md#check-client-side-links) separately from buttons.

Screen steps require UI Verifier 0.21.0 or later. For earlier versions, use the invoice guide above.

## Design system health

[Add a Storybook Docs page](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/health.md) to find components with failing tests, layout issues or missing evidence. Select a ring to inspect the checks behind it, then open a component to see its stories.

![Browser tests, layout checks and token usage with a breakdown by component.](https://raw.githubusercontent.com/WebMCP-org/ui-verifier/v0.21.0/.github/media/health-overview.png)

[Check composition](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/contracts.md#check-how-parts-fit-together) · [Verify HTML and service fixtures](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/evidence.md#static-artifacts-and-service-data) · [Import Vitest results](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/reports.md) · [Calibrate checks](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/calibration.md)

## Working on the verifier

With [Vite+](https://viteplus.dev/guide/global-cli) installed, build the package and run the standalone consumer from a checkout.

```sh
vp install --frozen-lockfile --ignore-scripts
vp exec playwright install chromium
vp run test:consumer
```

The tarball and demo appear in `artifacts/`. See [development](https://github.com/WebMCP-org/ui-verifier/blob/main/docs/development.md) for focused checks and [distribution](https://github.com/WebMCP-org/ui-verifier/blob/main/DISTRIBUTION.md) for upgrades and release checksums.

[Report a vulnerability](https://github.com/WebMCP-org/ui-verifier/blob/main/SECURITY.md) · [MIT license](https://github.com/WebMCP-org/ui-verifier/blob/main/LICENSE)
