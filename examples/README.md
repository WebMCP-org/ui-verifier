# Try UI Verifier on Orders

The two Order stories look alike after a reset. In **Original**, incrementing and then resetting shows zero but submits one. **Repaired** submits zero. The example checks the form value, component placement and the native element’s slots and events.

## Get the demo

Use Node 24.11+ and pnpm 11.9.0. If you already extracted the ZIP, go to [Run the checks](#run-the-checks).

[Download the demo](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.21.0/ui-verifier-demo.zip) and extract it into a new directory, or run the following in a fresh folder.

```sh
(
  set -e
  release=https://github.com/WebMCP-org/ui-verifier/releases/download/v0.21.0
  curl -fLsS "$release/ui-verifier-demo.zip" -o ui-verifier-demo.zip
  curl -fLsS "$release/ui-verifier-demo.zip.sha256" -o ui-verifier-demo.zip.sha256
  shasum -a 256 -c ui-verifier-demo.zip.sha256
  unzip -q ui-verifier-demo.zip -d ui-verifier-demo
)
cd ui-verifier-demo
```

On Linux you can use `sha256sum -c` in place of `shasum -a 256 -c`. From a source checkout, run the [packed consumer check](https://github.com/WebMCP-org/ui-verifier#working-on-the-verifier) and open `artifacts/` instead.

## Run the checks

Keep `orders/` beside `ui-verifier.tgz`. Start from the folder containing both.

```sh
shasum -a 256 -c ui-verifier.tgz.sha256
cd orders
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec playwright install chromium
pnpm run check:react
pnpm run check:native
```

Each `check:` script builds a Storybook, runs the installed CLI and checks that the original fails for the expected reason and the repair passes. The native example also checks a six-state model.

## Check what the verifier can distinguish

After the builds above, run `pnpm run study` for React or `pnpm run study --native` for the native element. Add `--prove` with Lean installed. These commands update the matching static health snapshot and save raw observations in `results/`.

In **Health → All reports → Test results → Calibration**, open **Paired changes**. Disabling the submitted field hides a second mistake in its name. Restoring the field should reveal it. **Reuse → Journeys** lets you switch between image and accessibility measurements. The React stories look alike even though resetting produces different form data. Keep the behavioral check.

The host owns the `scenarios.ts` and `study.ts` files. UI Verifier supplies the browser, grading, health views and optional proofs.

## Try an automated repair

Run `pnpm run repair` in `orders/` after the React build. It introduces two stale writes through Storybook controls and checks each proposed edit in Chromium. Add `--prove` to check each model with Lean, or try `--fault reset` for a single defect. Follow the [three counterexamples](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/evidence.md#watch-a-repair-get-rejected) and inspect the numbered evidence files in the directory printed by the command.

## Measure something specific to your product

Run `node submission.mjs` after the React build. It visits each story twice, increments the quantity, resets the form and reads both the visible value and the actual form entry. Only the form entry consistently distinguishes the two stories. Add `--prove` to check all four combinations of those two signals with Lean. Use `--json` to see the captured inputs.

To try your own behavior, change the interaction and measurements in `submission.mjs`. Keep separate runs for each story. Use `compareStories` to find combinations with no unnecessary measurements and `selectSignals` to check which pairs are still unresolved.

## Open Storybook

In `orders/`, run `pnpm run dev` for React on port 6006 or `pnpm run dev:native` for custom elements on port 6007. To [choose a different port](https://storybook.js.org/docs/api/cli-options), append `--port 6017` to either command. Open the URL Storybook prints.

Select **Order → Original** and the **UI Verifier** panel. Expand **FC01** to see the reset, then select **Repaired**. Both stories display the same count. Compare the reported form entries and the replay steps.

For the native build, open **Health → All reports → Test results → Markup**. The example in `checkout.html` has two deliberate mistakes. Search for `hlp` to find a misspelled slot and `--orders-txt` to find an undeclared CSS token. These are independent of the reset behavior checked in the browser.

To see the raw finding, run `pnpm exec verify-ui stories build-react --story order--original --json`. This command exits with code 1. Change the story ID to `order--repaired` for a passing result.

## Replay the model with Lean

The release ZIP includes the checked models and theorems in `proofs/` beside `orders/`. With [Lean 4.37.1](https://github.com/leanprover/lean4/releases/tag/v4.37.1) on your path, run `pnpm run prove` in `orders/`. The command writes the cart composition, counter examples, invoice decisions and order summary states to `proofs/`. Each pair has readable JSON and a standalone theorem. Run `lean -DwarningAsError=true proofs/original.lean` to check the counterexample again. A checked counterexample means the original model is broken. Browser checks still verify what the form submits.

## Verify the order review screen

If your preview includes `orders/screen.stories.ts`, run these commands inside `orders/` after installing Chromium.

```sh
pnpm run review:screens
```

The command should exit with **1**. Both **Original** and **Late Display** end with a total and shipping options. In Original, shipping starts after the invoice reply. In Late Display, the request starts on time but the result stays hidden. Original also replaces the editor and submits twice. Open `results/screens/current-scorecard.html` or run `pnpm run dev:screens` and [open Health](http://localhost:6008/?path=/docs/health--docs). Look for **8 passed** and **4 failed** under **All reports → Test results**.

```sh
pnpm exec verify-ui stories build-screens --story order--repaired
pnpm exec verify-ui stories build-screens --story order--return-visit
```

Each focused replay should exit with **0**. **Return Visit** checks that the loading invoice and then the total appear exactly once in the order summary. The $48 invoice stays visible after an older $42 reply for the same order. With Lean installed, `pnpm run prove` also checks that [reply decision](https://github.com/WebMCP-org/ui-verifier/blob/main/docs/proofs.md#which-reply-can-update-the-screen) and writes a counterexample for matching only the order number. [Adapt the checks to your own story](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/screens.md).

## Check focus and the effect of pressing a button

If your preview includes `verify-ui focus`, run this inside `orders/` after `pnpm run review:screens`. The command activates buttons in fresh copies of the disposable example.

```sh
pnpm exec verify-ui focus build-screens --book shop --theme light --width 390 --height 844 --json > results/screens/keyboard.json
```

In `pnpm run dev:screens`, refresh [Health](http://localhost:6008/?path=/docs/health--docs). Under **All reports → Test results → Keyboard**, all eight presses should keep or move focus. Now open **Screen steps**. In **Original**, pressing Enter on **Approve order** and clicking again sends two approvals. **Repaired** keeps focus on **Approval pending** and ignores the second activation. A focus check alone would miss the duplicate. [Use keyboard evidence in your dashboard](https://github.com/WebMCP-org/ui-verifier/blob/main/docs/health.md#find-lost-keyboard-focus).

## Measure an unrelated update

If your preview includes `orders/profile.stories.tsx`, run `pnpm run review:profile` and then `pnpm run dev:profile` inside `orders/`. Open [Health](http://localhost:6009/?path=/docs/health--docs) and select **All reports → Test results → Screen steps**. Both edits pass. One delivery note records an extra update. The check is advisory, so the expected exit code is **0**. [Measure your own screen](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/rendering.md).

## Bring it to another Storybook

Use the [integration guide](https://github.com/WebMCP-org/ui-verifier/blob/v0.21.0/docs/integration.md) to install this version in your own Storybook. The policy, selectors, manifests and source inventory in `orders/config.ts` belong to the example. Replace them with one real interaction from your project. Keep a deliberately broken case to verify the check can fail.
