# Would the check catch the bug?

Use a valid story, a different valid implementation and a deliberate defect. Run the **same** observation on all three. Declare the expected failures before replay. A failing control only gets credit when the right check reports the right cause.

For a runnable example with reversible edits and two simultaneous failures, [try the paired study](studies.md#catch-a-second-defect).

## Try the Orders example

After [building the React example](../README.md), run this module from the Orders directory. It changes a hidden field in memory. The visible quantity stays the same. The check reads what the form would submit.

```js
import { runBrowserCalibration } from "@mcp-b/ui-verifier/runner/calibration";

const report = await runBrowserCalibration({
  books: { shop: { directory: "build-react" } },
  engines: ["chromium"],
  scenarios: {
    order: {
      book: "shop",
      storyId: "order--repaired",
      plan: {
        checks: [{ id: "payload", coverage: 1 }],
        controls: [
          { id: "original", witness: "quantity:0", failures: [] },
          { id: "equivalent", witness: "quantity:00", failures: [] },
          { id: "stale", witness: "quantity:1", failures: [{ id: "payload", code: "different" }] },
        ],
      },
      async prepare(page, id) {
        return page.locator('input[name="quantity"]').evaluate((field, id) => {
          if (id === "equivalent") field.value = "00";
          if (id === "stale") field.value = "1";
          return field.name + ":" + field.value;
        }, id);
      },
      async inspect(page) {
        const same = await page.locator("form").evaluate((form) => {
          const value = new FormData(form).get("quantity");
          const shown = form.querySelector('input[aria-label="Quantity"]').value;
          return (
            typeof value === "string" && /^\d+$/.test(value) && Number(value) === Number(shown)
          );
        });
        return [
          {
            id: "payload",
            coverage: 1,
            ...(same ? { outcome: "pass" } : { outcome: "fail", code: "different" }),
          },
        ];
      },
    },
  },
});
console.table(report.results[0].controls);
process.exitCode = report.outcome === "pass" ? 0 : 1;
```

This example treats leading zeroes as equivalent quantities. Decide that with the owner of the contract. For an identifier where the digits matter, use exact string equality.

The runner opens a fresh context per control and engine using the [browser matrix](browser.md). Pass `ready` for a plain Storybook. Keep story IDs, selectors and fixtures with the application. Use simple scenario and control keys such as `order` and `wrong-id`. The optional `screenshots` directory receives the prepared frames before interaction. A page error invalidates the result even after a check returns.

## Read the result

| Verdict        | What to do                                                                                |
| -------------- | ----------------------------------------------------------------------------------------- |
| `allowed`      | The valid variation passed. Keep it when tightening the check.                            |
| `caught`       | All intended causes matched. Review whether the example represents a likely mistake.      |
| `missed`       | Add an observation of the escaped effect.                                                 |
| `false-alarm`  | Check the reference with the product owner. Accept equivalent behavior where appropriate. |
| `wrong-reason` | Inspect the expected and observed check IDs and codes, including any extra failures.      |
| `inconclusive` | Repair the setup, coverage or missing observations before drawing conclusions.            |

For source checks and saved runs use `calibrate(plan, observations)` from `@mcp-b/ui-verifier/calibration`. Each observation has an `id`, a measured `witness` and a list of `checks` with `id`, `coverage`, `outcome` and a stable `code` for each failure. The plan requires a valid case and at least one negative example per check. Check and control inventories must match exactly. Each check must reach its planned minimum coverage. An incomplete run returns `unknown` even if other controls failed. Only `pass` permits a [repair review](evidence.md#check-a-proposed-repair) to continue.

Read the witness from the rendered input or edited source. A no-op edit, a stale selector or an exception supplies no evidence of detection. For example, confirm a hidden element actually left the layout before claiming that a visibility check missed it. Probe a different consequence than the witness whenever possible. Keep checks independent of the case ID. Store small fixture values or opaque IDs, never personal data.

A successful calibration covers its listed examples. Try new faults after saving the checks, and include a previously unseen valid variation. For finite assignments to independent slots, the [Lean check](proofs.md#check-independent-assignments) also tests whether any slot can safely go unchecked.
