import type { ScreenStep } from "@mcp-b/ui-verifier/storybook/screen";

export const edit = {
  kind: "editor",
  name: "Keep editing while the total changes",
} as const satisfies ScreenStep;
export const limit = {
  kind: "render",
  name: "Keep the delivery note idle while the total changes",
  region: "Delivery note",
  control: "Order",
  maxCommits: 0,
} as const satisfies ScreenStep;
const screen = [edit, limit];
export const profiles = {
  "checkout--extra-update": { screen },
  "checkout--stable-note": { screen },
};
