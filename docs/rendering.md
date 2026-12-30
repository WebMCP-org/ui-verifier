# Did the delivery note need to update?

An invoice changes from $42 to $48 while someone is typing. Both examples keep the draft, focus and selected text. One also updates the note when only the total needs to change. Use this check when your team has agreed that a particular part of a screen should stay idle.

This is a **source preview**. Version 0.20.0 predates the `render` screen step.

## Try it in Orders

In the [preview's orders directory](https://github.com/WebMCP-org/ui-verifier/tree/main/examples#measure-an-unrelated-update), install the dependencies and Chromium, then run the following commands.

```sh
pnpm run review:profile
pnpm run dev:profile
```

Open [Health](http://localhost:6009/?path=/docs/health--docs) and select **All reports → Test results → Screen steps**. Expect three passes and one advisory. Expand the advisory to see the limit and the count at both widths. The command exits with **0** because this budget is advisory.

| Story                                                                                                            | User's edit | Order commits | Delivery note commits |
| ---------------------------------------------------------------------------------------------------------------- | ----------- | ------------: | --------------------: |
| [Extra Update](http://localhost:6009/?path=/story/checkout--extra-update&addonPanel=mcp-b%2Fui-verifier%2Fpanel) | Preserved   |             1 |                     1 |
| [Stable Note](http://localhost:6009/?path=/story/checkout--stable-note&addonPanel=mcp-b%2Fui-verifier%2Fpanel)   | Preserved   |             1 |                     0 |

In [the React example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/profile.stories.tsx), the invoice subscribes to price changes. Extra Update constructs the note inside that subscription. Stable Note receives the same child from its parent. The change is small enough that its measured time can round to zero. The commit count still distinguishes the two implementations.

## Instrument a screen you own

Pick one action, a region to watch and a second region that should update. The second region is the control. It tells you whether profiling was active during the action. Give both boundaries unique, stable names. Keep each observer local to one mounted story.

```ts
import { trackCommits, type ScreenStep } from "@mcp-b/ui-verifier/storybook/screen";

export const noteBudget = {
  kind: "render",
  name: "Keep the note idle while the total changes",
  region: "Delivery note",
  control: "Order",
  maxCommits: 0,
} as const satisfies ScreenStep;

export const targets = { "checkout--stable-note": { screen: [noteBudget] } };
export const loaders = [() => ({ observer: trackCommits(noteBudget) })];
```

[Give the addon the targets](screens.md#declare-the-steps) and use the loader in the story. In React, pass `loaded.observer.onRender` to both [Profiler](https://react.dev/reference/react/Profiler) boundaries. Place each boundary around the actual work. An outer profiler that updates every time its parent renders may count commits even when an inner component skips its own work.

```tsx
<Profiler id={noteBudget.control} onRender={observer.onRender}>
  <Invoice>
    <Profiler id={noteBudget.region} onRender={observer.onRender}>
      <DeliveryNote />
    </Profiler>
  </Invoice>
</Profiler>
```

In `play`, check that the old price is visible, find a stable element inside the note and start measuring immediately before the change. Use the product's own completion signal. For an asynchronous transition, wait for all work you intend to count.

```ts
import { recordStep } from "@mcp-b/ui-verifier/storybook/screen";
import { expect, within } from "storybook/test";

const page = within(canvasElement);
await expect(page.getByText("$42")).toBeVisible();
const finish = loaded.observer.begin(() => page.queryByRole("textbox", { name: "Delivery note" }));
loaded.order.change();
await expect(await page.findByText("$48")).toBeVisible();
await recordStep(reporting, noteBudget, finish(!page.queryByText("$42")));
```

Here `loaded.order` is the host fixture. Supply the same observer instance to the rendered screen and to `play`. To check whether the user's draft actually survived, add an independent [editor step](screens.md#record-what-the-story-observes).

### Read the result

- **Pass** requires both mounts before the action, a confirmed change, at least one update in the control and the same connected element in the region. The count must fit the budget.
- **Fail** means the region exceeded its limit, remounted or lost its tracked element. Look for a changed prop, provider value, key or subscription. Check what needs to change before optimizing it.
- **Needs evidence** means the measurement was incomplete. A regular React production build disables profiling by default. The [example config](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/.storybook-profile/main.ts) applies [React's profiling build](https://react.dev/reference/dev-tools/react-performance-tracks#using-profiling-builds) only to this measurement Storybook. The Vite plugin registers the exact client alias after Storybook registers its own React aliases.

The `commits` rule defaults to `warn`. A [policy](evidence.md) with `rules: { commits: { severity: "error", limit: 1 } }` makes missing evidence and failed checks block CI. The smaller of the step and policy limits wins. The separate top-level `targets[id].commits` checks form events.

Each callback counts one commit at the named boundary, including nested updates. A commit can include many components. Keep profiling enabled and both observers connected for the entire measurement. The check trusts that wiring and the host's change signal. For another renderer, use `checkRegion` from `@mcp-b/ui-verifier/performance/region` only if you can supply equivalent observations. A DOM mutation count measures something different.

## Measure speed separately

Render duration excludes browser layout and paint. To measure responsiveness, choose a user action and a visible or usable outcome. Run matched production builds on one runner, warm both, then alternate which one runs first. Keep that experiment separate from the profiling build.

`compareLatency(subject, pairs, toleranceMs)` from `@mcp-b/ui-verifier/performance` expects at least 30 valid pairs of `{ first: "base" | "candidate", base: number, candidate: number }` in milliseconds. Omitting the tolerance gives you the medians and p95s with an unknown verdict. Review the noise in a repeated baseline before choosing a budget. Conflicting order effects or a spread across the tolerance can still leave the result unknown.

For a pure selector, `checkSelection` in the same module checks identity across one independent change and estimates direct invalidations for the subscribers you name. Confirm the effect in the real screen before acting on that estimate.
