import type { ScreenStep } from "@mcp-b/ui-verifier/storybook/screen";

export const openOrder = {
  kind: "progress",
  name: "Open order 1043",
  held: "invoice",
  independent: "shipping options",
} as const;

export const updateTotal = {
  kind: "editor",
  name: "Receive an updated total while editing the note",
} as const;

export const approve = {
  kind: "action",
  name: "Approve the selected order twice",
  records: ["1042", "1043"],
  steps: [
    { action: "Approve order 1043", target: "1043" },
    { action: "Try again while pending", target: null },
  ],
} as const;

const screen = [openOrder, updateTotal, approve] satisfies ScreenStep[];

export const targets = {
  "order--original": { screen },
  "order--late-display": { screen },
  "order--repaired": { screen },
};
