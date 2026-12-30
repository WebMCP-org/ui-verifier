import { readFileSync } from "node:fs";
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { targets } from "./screen-plan.ts";

export const folder = "results/screens";

export function screenHealth() {
  const files = [
    "screen.stories.ts",
    "screen-plan.ts",
    "screen-health.ts",
    "review-order.ts",
    "invoice.ts",
    "revisit.ts",
    "review-order.css",
    ".storybook-screens/main.ts",
    "package.json",
    "pnpm-lock.yaml",
  ].map((path) => ({ path, text: readFileSync(path, "utf8"), owner: "orders" }));
  return collectHealth({
    books: ["shop"],
    screenTargets: { shop: targets },
    evidence: { folder },
    files,
    storyBook: (file) => (file.path.endsWith(".stories.ts") ? "shop" : undefined),
    styles: {
      tokenPrefix: "--orders-",
      role: (file) => (file.path.endsWith(".css") ? "component" : undefined),
    },
  });
}
