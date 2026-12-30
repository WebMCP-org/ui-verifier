import { visits } from "./revisit.ts";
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

export const reopen = {
  kind: "details",
  name: "Keep the new invoice when earlier replies arrive",
  events: [
    ...visits.map(({ record, request }) => ({ type: "open" as const, record, request })),
    ...visits.toReversed().map(({ request }) => ({ type: "reply" as const, request })),
  ],
} as const satisfies ScreenStep;

// Hold the last request open, then release it before either older reply.
// Require exactly one invoice output in the summary at each boundary.
export const invoiceSummary = {
  id: "order/summary",
  version: "1",
  parts: [
    { part: "order" },
    { part: "summary", owner: "order" },
    { part: "shipping", owner: "summary" },
    { part: "loading", owner: "summary", when: { pending: true } },
    { part: "total", owner: "summary", when: { pending: false } },
  ],
  selectors: {
    order: "main.dispatch",
    summary: "dl",
    shipping: 'output[aria-label="Shipping"]',
    loading: 'output[aria-label="Invoice total"][aria-busy="true"]',
    total: 'output[aria-label="Invoice total"]:not([aria-busy="true"])',
  },
};

export const waiting = {
  kind: "composition",
  name: "Keep the loading invoice in the order summary",
  contract: { ...invoiceSummary, facts: { pending: true } },
} as const satisfies ScreenStep;

export const settled = {
  kind: "composition",
  name: "Replace the loading invoice with one total in the summary",
  contract: { ...invoiceSummary, facts: { pending: false } },
} as const satisfies ScreenStep;

const screen = [openOrder, updateTotal, approve] satisfies ScreenStep[];

export const targets = {
  "order--original": { screen },
  "order--late-display": { screen },
  "order--repaired": { screen },
  "order--return-visit": { screen: [reopen, waiting, settled] },
};
