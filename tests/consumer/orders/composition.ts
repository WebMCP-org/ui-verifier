import type { JsxComposition } from "@mcp-b/ui-verifier/composition/jsx";

export const cart = {
  file: "Cart.tsx",
  contract: {
    id: "checkout",
    version: "1",
    component: "Cart",
    parts: [
      { part: "form" },
      { part: "fieldset", owner: "form" },
      { part: "legend", owner: "fieldset" },
    ],
  } satisfies JsxComposition,
};
