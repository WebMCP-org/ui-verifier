# Check a screen through a real interaction

On the order review screen, people should see shipping options while the invoice loads. Both implementations below end with the same pixels and accessibility tree. Only one shows shipping options before the invoice arrives.

The screen example and skills are in the source preview. Version 0.20.0 includes the [invoice walkthrough](integration.md) and the [standalone action checker](contracts.md#check-which-record-an-action-affects). It predates `storybook/screen`.

## See the difference

Use the [packed Orders example](https://github.com/WebMCP-org/ui-verifier/tree/main/examples#verify-the-order-review-screen) from this revision. In its `orders/` directory, run `pnpm run review:screens`. It builds a third, independent Storybook and measures every example in Chromium at 320 and 1280 pixels. The examples include deliberate failures, so the expected exit code is **1**.

| Story        | While the invoice is pending          | After a total change          | Two approvals |
| ------------ | ------------------------------------- | ----------------------------- | ------------- |
| Original     | Shipping has yet to start             | A new editor copies the draft | Two callbacks |
| Late Display | Shipping has started but stays hidden | Same focused edit             | One callback  |
| Repaired     | Shipping is available                 | Same focused edit             | One callback  |

Run `pnpm run dev:screens`, open [Repaired](http://localhost:6008/?path=/story/order--repaired&addonPanel=mcp-b%2Fui-verifier%2Fpanel) and select **UI Verifier**. Use **Replay** to start with a new fixture. [Health](http://localhost:6008/?path=/docs/health--docs) shows the [results for all twelve steps](health.md#track-screen-steps). A focused replay of the repaired story should exit with **0**.

```sh
pnpm exec verify-ui stories build-screens --story order--repaired --json
```

## Start with the screen people use

Follow the route to the module the app renders. Import that module with the styles and providers that affect the interaction. For a new product, [set up Storybook for your framework](https://storybook.js.org/docs/get-started/install) and put the screen in a module the eventual app can import. If two screens need the same confirmation dialog, agree on its keyboard and focus behavior before sharing it.

Use safe examples. Replace only the boundary the story needs, such as a callback, socket, clock or network request. Keep each story's state isolated and release held work during cleanup. Try the interaction in the preview with the person deciding what should happen. Agree on the pending state, what should stay usable and the effect the user expects.

## Declare the steps

[Register the addon](storybook.md#add-to-an-existing-storybook) once. Share a plan between the story and its target. Names appear in the panel, reports and diagnostics. Use stable descriptions and synthetic record IDs.

```ts
// screen-plan.ts
import type { ScreenStep } from "@mcp-b/ui-verifier/storybook/screen";

export const openOrder = {
  kind: "progress",
  name: "Open order 1043",
  held: "invoice",
  independent: "shipping options",
} as const satisfies ScreenStep;

export const targets = {
  "order--repaired": { screen: [openOrder] },
};
```

In `.storybook/main.ts`, import `targets` and use `{ name: "@mcp-b/ui-verifier/storybook", options: { targets } }` in the existing addons list. Merge other options and targets you already have. The keys match story IDs in `index.json`.

## Record what the story observes

Use the [play context](https://storybook.js.org/docs/writing-tests/interaction-testing) to report once per name. Here the host fixture answers shipping synchronously, records each start and holds the invoice promise until release. For an asynchronous operation, wait for its own independent signal with a bounded wait. A timeout by itself cannot establish why the result is missing.

```ts
import { recordStep } from "@mcp-b/ui-verifier/storybook/screen";
import { openOrder } from "./screen-plan";

// Inside play({ reporting, step, ... }) with the host fixture and canvas in scope
await step(openOrder.name, async () => {
  const shipping = () => ({
    started: order.requests.includes("shipping:1043"),
    available: !!page.queryByText("Standard or express")?.checkVisibility(),
  });
  let whileHeld;
  try {
    await userEvent.click(page.getByRole("button", { name: "Open order 1043" }));
    whileHeld = { held: order.requests.includes("invoice:1043"), ...shipping() };
  } finally {
    order.release();
  }
  await page.findByText("$42");
  await recordStep(reporting, openOrder, {
    whileHeld,
    afterRelease: { settled: true, ...shipping() },
  });
});
```

The [working story](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/screen.stories.ts) includes the fixture, loader, canvas queries, [other steps](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/screen-plan.ts) and [screen](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/review-order.ts). Use the observation that matches your claim.

| Step               | What to observe                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `progress` · AS02  | Both reads are required on a fresh visit. Confirm the held request arrived. Record whether the other operation started and whether its result is usable, both immediately before release and after settling. A cache hit without a matching start leaves the claim unknown.                                                                                                                                                                                  |
| `editor` · ST09    | Focus a nonempty draft, select text and call `const compare = trackEditor(findEditor)`. After observing a separate update, pass `compare(updateSeen)` to `recordStep`. Use a fresh lookup for the same input, textarea or contenteditable. The check compares node identity, focus, text and selection at two checkpoints. Passwords and unobservable selections stay unknown. Formatting, undo history and intermediate focus changes need separate checks. |
| `action` · ST08    | Supply the [action plan](contracts.md#check-which-record-an-action-affects) with `records` and `steps`. Pass a sequence of `{ displayed, effects }` observations. Read the displayed ID before activation. Snapshot the cumulative callback log after each step. A `null` target forbids an additional effect.                                                                                                                                               |
| `details` · AS03   | Open a record, switch to another and return. Match each visible detail to the request that supplied it. Observe after every open, reply and cancellation.                                                                                                                                                                                                                                                                                                    |
| `composition`      | [Check a region during play](#check-composition-during-an-interaction). Confirm the moment with an independent signal and pass the connected canvas.                                                                                                                                                                                                                                                                                                         |
| `render` · commits | [Count updates in a retained region](rendering.md) during a confirmed change elsewhere. Observe both mounts and a control update. Missing profiling evidence stays unknown.                                                                                                                                                                                                                                                                                  |

The preview keeps flags, event types, declared IDs and aggregate measurements. It checks them against the configured plan. The host still has to observe the correct operation, control and callback. Keep private values out of story names, assertions, logs and screenshots.

## Check composition during an interaction

A loading indicator can appear twice or outside the summary, then disappear before the final scan. In **Return Visit**, the story checks where the invoice appears while the latest request is pending and again just after the reply. Both checks use the same [parts and selectors](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/screen-plan.ts).

For an existing [rendered composition](contracts.md#check-how-parts-fit-together), reuse the contract and give the checkpoint its own name.

```ts
import type { ScreenStep } from "@mcp-b/ui-verifier/storybook/screen";

export const waiting = {
  name: "Keep the loading invoice in the order summary",
  kind: "composition",
  contract: {
    id: "order/summary",
    version: "1",
    parts: [{ part: "summary" }, { part: "loading", owner: "summary" }],
    selectors: {
      summary: "dl",
      loading: 'output[aria-label="Invoice total"][aria-busy="true"]',
    },
  },
} as const satisfies ScreenStep;
```

Include `waiting` in the target's `screen` array. Inside the [open-order step](#record-what-the-story-observes), call this before releasing the invoice.

```ts
await recordStep(reporting, waiting, {
  canvasElement,
  reached: order.requests.includes("invoice:1043"),
});
```

The fixture controls release, so its request log confirms the checkpoint independently of the indicator. Checking the indicator itself to decide whether to measure would hide a missing indicator.

Share the same declaration in both places. The preview compares a revision of the serialized contract and checks the observed parts against its own target. The play report carries named placements, including duplicates. It omits CSS selectors, DOM text and unexpected slot names. A different declaration, detached canvas or unconfirmed boundary leaves the step unknown. Invalid or overlapping selectors produce an error.

The check includes hidden parts and follows assigned slots. Use visibility and focus assertions for what people can reach. Each step covers the sampled moment. Use `renderedComposition` for a separate check of the final tree. To check whether the rules distinguish loading and ready states, [verify the model](proofs.md#can-one-screen-satisfy-two-states).

## Catch a late reply

Open [Return Visit](http://localhost:6008/?path=/story/order--return-visit&addonPanel=mcp-b%2Fui-verifier%2Fpanel). The first visit to order 1043 requests a $42 invoice. Open 1042, then return to 1043. The new invoice is $48. Deliver it first. The two older replies must leave $48 on screen. Checking the heading and the approval callback alone would miss a $42 invoice under the correct order number.

Use this contract when each selection starts a **fresh load**. Give every request a synthetic ID, even if the record repeats. Match the visible value to a unique fixture response. Use a separate expectation for warm data, cached values, errors or intentional stale displays.

```ts
import { checkDetails, detailSchedules } from "@mcp-b/ui-verifier/behavior/details";

const visits = [
  { record: "1043", request: "first" },
  { record: "1042", request: "middle" },
  { record: "1043", request: "return" },
];
for (const events of detailSchedules(visits)) {
  const rows = await exerciseScreen(events); // Your fixture drives the screen and reads it back.
  const result = checkDetails("Return to 1043", { events }, rows, "browser");
  if (result.outcome !== "pass") throw new Error(JSON.stringify(result));
}
```

[The Orders fixture](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/revisit.ts) observes the request at the service boundary, the record in the heading and the actual invoice on screen. Record one row per settled event, in order.

```ts
// A sample observation after the older reply arrived last
const row = { event: { type: "reply", request: "first" }, selected: "1043", detail: "return" };
```

An `open` event includes `record` and `request`. A `reply` or `cancel` includes `request`. Each open needs exactly one reply or a confirmed cancellation after switching away. A pending view has `detail: null`. Leave unobserved values undefined. Missing evidence or a different event makes the result unknown. For a configured step the recommended policy exits with 1 on a mismatch and 2 on missing evidence. Set `AS03` to `"warn"` for an advisory rollout.

Keep one readable sequence in the story with `{ kind: "details", name, events }` and pass the rows to `recordStep`. Use [a focused test](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/check-visits.mjs) for permutations. The generator preserves the open order and yields only deliveries after their request, without cancellations. Two visits give 3 schedules, three give 15 and four give 105. Start small. For a pure reply decision, you can also [check a model with Lean](proofs.md#which-reply-can-update-the-screen).

## Choose where the decision happens

The panel and `verify-ui stories` apply the same [policy](evidence.md#policy-and-ci). Missing steps and `--initial` runs yield unknown evidence. Duplicate observations for one name are an error. Give repeated visits distinct names. Use the [composition checks](contracts.md) alongside these steps for required regions, parts and owners.

The standalone runner blocks service workers and external HTTP. If the story uses a browser service worker, keep the project's compatible runner. In a host test, assert the returned finding explicitly with `expect((await recordStep(reporting, openOrder, trace)).outcome).toBe("pass")`. The reporter alone records a warning on a mismatch so addon policy can decide severity. The explicit assertion requires a pass regardless of that policy. The pure checks also work outside Storybook via `/behavior/progress`, `/behavior/editor`, `/behavior/details` and `/behavior/actions`.

## Give an agent one task

Use any of these [Agent Skills](https://agentskills.io/specification) independently. Point your agent at the file or copy its directory into the skills location your project uses. In the installed package, look under `node_modules/@mcp-b/ui-verifier/skills/`. Nothing activates automatically.

- [Build the screen](../skills/build-storybook-screen/SKILL.md) — “Bring invoice approval into Storybook. Reuse the app module and show me a successful approval and a rejected one with local data. Link the live preview and identify the shared code.”
- [Check the interaction](../skills/check-screen-behavior/SKILL.md) — “Select 1043, approve it and try again while it is pending. Show which callback fired. Prove the check catches a duplicate and a stale ID.”
- [Repair a regression](../skills/repair-screen-regression/SKILL.md) — “Fix the reproduced issue within the invoice feature. Keep the approved behavior and check unchanged. Try the reverse selection too. Finish with the focused replays and record any open decision.”
