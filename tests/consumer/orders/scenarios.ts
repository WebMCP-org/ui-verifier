import { attributeScenario } from "@mcp-b/ui-verifier/runner/calibration";

export function studyOptions(native: boolean) {
  const selector = native ? "order-quantity" : 'input[type="hidden"]';
  const quantity = attributeScenario({
    book: "shop",
    storyId: "order--repaired",
    label: "Order quantity",
    checks: [{ id: "submitted", coverage: 1 }],
    controls: [
      { id: "original", label: "Unchanged order", edits: [], failures: [] },
      {
        id: "named",
        label: "Give the form a name",
        edits: [{ selector: "form", name: "aria-label", from: null, to: "Order" }],
        failures: [],
      },
      {
        id: "renamed",
        label: "Submit under the wrong name",
        edits: [{ selector, name: "name", from: "quantity", to: "items" }],
        failures: [{ id: "submitted", code: "wrong-name" }],
      },
      {
        id: "disabled",
        label: "Disable the submitted field",
        edits: [{ selector, name: "disabled", from: null, to: "" }],
        failures: [{ id: "submitted", code: "missing" }],
      },
    ],
    async inspect(page) {
      const code = await page.locator("form").evaluate((form) => {
        if (!(form instanceof HTMLFormElement)) throw new Error("Missing order form.");
        const order = new FormData(form);
        return order.has("items")
          ? "wrong-name"
          : order.get("quantity") === "0"
            ? undefined
            : "missing";
      });
      return [
        {
          id: "submitted",
          coverage: 1,
          ...(code ? { outcome: "fail" as const, code } : { outcome: "pass" as const }),
        },
      ];
    },
  });
  const command = native ? "pnpm run study --native" : "pnpm run study";
  return {
    folder: native ? "results/native" : "results/react",
    calibration: { scenarios: { quantity }, pairs: true, command },
    comparison: { book: "shop" as const, viewports: [{ width: 390, height: 844 }], command },
  };
}
