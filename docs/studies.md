# Compare stories and challenge the checks

Use these two studies independently. Both run on demand against a static Storybook. Installing the addon or collecting health never launches an extra browser run.

## Try it on a small selection

Build Storybook with the current [addon](storybook.md). Install Playwright, Chromium and Vite in the host. Choose at least two stories. The filter matches a substring of a story ID. You can repeat `--story` instead.

```sh
pnpm exec verify-ui compare storybook-static --book shop --filter order-- \
  --viewport 390x844 --viewport 1280x880 --out results/comparison.json
```

Each repeat opens each story twice per viewport in isolated contexts. The first visit embeds the story before play. The second allows play to complete. For 10 stories, two viewports and the default two repeats, budget 80 visits. Omit the viewport flags for a single 800 × 720 viewport. Use `--workers` to adjust concurrency or `--repeats` to repeat the entire selection more times. A missing story, failed play, changing build or missing capture invalidates the run.

The readiness wait defaults to 24 seconds. For stories with long play functions, choose `--timeout 60000`. To retry only visits that time out during readiness, add `--retry-timeout 90000`. This makes one fresh attempt per affected visit, keeps the other measurements and records each retry. Page errors, failed assertions, mixed revisions and browser changes still invalidate the comparison. The API options are `timeout` and `retryTimeout` in milliseconds.

Read the number of **unresolved pairs**. If it is nonzero, inspect the linked stories and compare interactions, outputs and failure cases. A successful command means the comparison completed. Even a perfect image and accessibility match cannot justify deleting a story on its own.

Each viewport contributes three signals in order. They are the opening image, the final image and the final accessibility tree. Only digests are saved. A difference counts only if each story produced a stable value across all repeats. A **minimal set** distinguishes all observed pairs and stops doing so if you remove any one member. Different minimal sets may have different sizes. If no set works, the report says so.

Use `compareStorybook(directory, options)` from `@mcp-b/ui-verifier/runner/comparison` to set `engine`, `now` (fixed epoch milliseconds), `theme`, `viewports` or `ready(page, id, stage, timeout)`. Without the addon, the host must confirm that the requested story reached `opening` or `final` successfully in `ready`. Throw on uncertainty. The runner fixes locale, timezone and motion preferences. Keep clocks, data and network fixtures deterministic. Health integration requires a matching [build revision](health.md).

Already have measurements? The pure module accepts up to 16 named signals, including behavioral observations from your own runner. Use the same column order and at least two repeats per story.

```js
import { compareStories, selectSignals } from "@mcp-b/ui-verifier/comparison";

const comparison = compareStories({
  signals: ["image", "submitted value"],
  observations: [
    {
      id: "order--original",
      samples: [
        ["same", "1"],
        ["same", "1"],
      ],
    },
    {
      id: "order--repaired",
      samples: [
        ["same", "0"],
        ["same", "0"],
      ],
    },
  ],
});
selectSignals(comparison, [0]).unresolved; // 1
comparison.minimal; // [[1]]
```

Use `unresolvedPairs(comparison, [0])` to iterate every matching pair on demand. The optional third argument is a set of story IDs. A pair is included if either story is in the set. The compact profiles store equality classes for each signal and omit the original readings.

## Catch a second defect

The [Orders demo](https://github.com/WebMCP-org/ui-verifier/blob/main/examples/README.md) pairs two independent mistakes on one form. Renaming the field submits the quantity under the wrong name. Disabling it hides the field from submission. Together, only the missing quantity is visible. Restoring the disabled field reveals the wrong name.

Declare the valid variations, intentional mistakes and expected codes in the host. The same inspector runs on every variation without receiving the edit IDs. Here is a complete scenario for the React demo.

```js
import { attributeScenario, runBrowserCalibration } from "@mcp-b/ui-verifier/runner/calibration";

const selector = 'input[type="hidden"]';
const quantity = attributeScenario({
  book: "shop",
  storyId: "order--repaired",
  checks: [{ id: "submitted", coverage: 1 }],
  controls: [
    { id: "original", edits: [], failures: [] },
    {
      id: "renamed",
      edits: [{ selector, name: "name", from: "quantity", to: "items" }],
      failures: [{ id: "submitted", code: "wrong-name" }],
    },
    {
      id: "disabled",
      edits: [{ selector, name: "disabled", from: null, to: "" }],
      failures: [{ id: "submitted", code: "missing" }],
    },
  ],
  async inspect(page) {
    const code = await page.locator("form").evaluate((form) => {
      const values = new FormData(form);
      return values.has("items") ? "wrong-name" : values.get("quantity") === "0" ? null : "missing";
    });
    return [
      { id: "submitted", coverage: 1, ...(code ? { outcome: "fail", code } : { outcome: "pass" }) },
    ];
  },
});
const scenarios = { quantity };
const run = await runBrowserCalibration({
  books: { shop: { directory: "build-react" } },
  engines: ["chromium"],
  scenarios,
  pairs: true,
  out: "results/calibration.json",
});
console.table(run.results[0].pairing.pairs);
```

Use stable selectors that continue to match exactly one element after editing. A `null` attribute value means absence. Each case must have a distinct activation witness. Include a valid variation beyond the unchanged baseline as you expand coverage. Keep raw reports local. They can contain selectors, attribute values and browser errors.

- The default run exercises only [single controls](calibration.md). Enabling `pairs` exercises every compatible combination of two edited controls in each scenario. Plan cost with `planPairs(scenario.plan, scenario.pairing.plan)` from `@mcp-b/ui-verifier/calibration/pairs`. Overlapping writes and structural edits such as `{selector, duplicate: true}` are listed as exclusions. The default `maxPairs` is 500 per engine. Exceeding it stops the run before launch.
- A pair must report exactly the expected failing checks. When two different causes compete for one check, the runner reverses the edit order in a fresh document, undoes the reported change and finally restores both. Each step reads both edits before and after undo. It compares check identity, coverage and cause with the original pair, surviving single and untouched baseline. `masked` means this sequence succeeded. `order-dependent` or `repair-failed` requires investigation. A missing step or an inactive edit is `inconclusive`.
- For custom fixtures, provide a [single-control scenario](calibration.md) and a `pairing` object. Its `plan` names the valid `baseline` and declares `changes[id]` as `{targets, restored}` for reversible changes, or `null` for structural ones. Its `prepare(page, applied, restored)` returns `{before, after}` witness pairs in application order. Do not pass the plan to the inspector. Use `calibratePairs(plan, pairing.plan, singleEvidence, pairEvidence)` for offline regrading.

## Show the evidence in Storybook

Pass the same scenario definitions and selection to [collectHealth](health.md) in the project config. Include fixtures and verifier configuration in the source revision. Keep the book ID identical across inventory, runner and health. The default filenames are `calibration.json` and `comparison.json`.

```ts
const evidence = {
  folder: "results",
  calibration: { scenarios, pairs: true, engines: ["chromium"] },
  comparison: {
    book: "shop",
    filter: "order--",
    viewports: [
      { width: 390, height: 844 },
      { width: 1280, height: 880 },
    ],
  },
};
```

Each section is optional. Set `command` on either to show the host's refresh instructions. Omit `calibration.pairs` or `calibration.engines` to accept the recorded scope. The health reader regrades the raw data against the current plan, hides private witnesses and ignores earlier builds. It never runs Lean. Open **All reports → Test results → Calibration** for control verdicts and **Reuse → Journeys** to change the signals and inspect examples. For a static site refresh both the report and the matching build with `updateHealthBuilds`.

## What Lean establishes

Use `--prove` on the comparison CLI or `prove: true` in either runner. Follow the [Lean setup](proofs.md). Replay the same projected claims with `proveComparison(subject, run.input)` from `@mcp-b/ui-verifier/lean/comparison` or `proveDiagnosis(subject, groupsForOneEngine)` from `@mcp-b/ui-verifier/lean/diagnosis`.

The comparison proof covers every subset of up to eight signals. It checks that a selection separates all measured pairs exactly when it includes a listed minimal set, and that every member of each listed set is essential. The diagnosis proof checks whether an example passed exactly when it contained no planted defect. When two different defect sets have identical readings in the same scenario, it also proves that no function of those readings can always identify the defect set. Absence of a collision gives no guarantee about new cases.

Only the finite projections enter these proofs. Capture, accurate fixtures, activation, grouping and the choice of expected behavior remain trusted. Keep each certificate with its raw input. For a quick diagnostic without Lean, call `diagnosisTable(groupsForOneEngine)` from `@mcp-b/ui-verifier/calibration/diagnosis`.
