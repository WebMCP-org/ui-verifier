import { existsSync, readFileSync } from "node:fs";
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { profiles } from "./profile-plan.ts";
import { targets } from "./screen-plan.ts";

function inventory(name: string, plan: typeof targets | typeof profiles, sources: string[]) {
  const files = [
    ...sources,
    "screen-health.ts",
    "storybook-health.ts",
    "review-order.css",
    "tokens.css",
    ".storybook-" + name + "/main.ts",
    "package.json",
    "pnpm-lock.yaml",
  ].map((path) => ({ path, text: readFileSync(path, "utf8"), owner: "orders" }));
  const folder = "results/" + name;
  return collectHealth({
    books: ["shop"],
    screenTargets: { shop: plan },
    evidence: {
      folder,
      ...(existsSync(folder + "/keyboard.json") && { keyboard: ["keyboard.json"] }),
    },
    files,
    storyBook: (file) => (/\.stories\.tsx?$/.test(file.path) ? "shop" : undefined),
    styles: {
      tokenPrefix: "--orders-",
      role: (file) =>
        file.path === "tokens.css"
          ? "tokens"
          : file.path.endsWith(".css")
            ? "component"
            : undefined,
    },
  });
}

export function screenHealth() {
  return inventory("screens", targets, [
    "screen.stories.ts",
    "screen-plan.ts",
    "review-order.ts",
    "invoice.ts",
    "revisit.ts",
  ]);
}

export function profileHealth() {
  return inventory("profile", profiles, [
    "profile.stories.tsx",
    "profile-plan.ts",
    ".storybook-profile/preview.ts",
    ".storybook/preview.ts",
  ]);
}
