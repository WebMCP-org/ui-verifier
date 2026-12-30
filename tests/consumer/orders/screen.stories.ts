import type { StoryContext } from "storybook/internal/types";
import { expect, userEvent, within } from "storybook/test";
import { recordStep, trackEditor } from "@mcp-b/ui-verifier/storybook/screen";
import { reviewOrder, type OrderService } from "./review-order.ts";
import { openOrder, updateTotal, approve } from "./screen-plan.ts";

function fixture() {
  const pending = Promise.withResolvers<string>();
  const requests: string[] = [];
  const approvals: string[] = [];
  let update: (id: string, total: string) => void;
  const service: OrderService = {
    invoice(id) {
      requests.push("invoice:" + id);
      return id === "1043" ? pending.promise : Promise.resolve("$36");
    },
    shipping(id) {
      requests.push("shipping:" + id);
      return id === "1043" ? "Standard or express" : "Standard";
    },
    approve: (id) => approvals.push(id),
    onTotal: (listen) => {
      update = listen;
    },
  };
  return {
    service,
    requests,
    approvals,
    release: () => pending.resolve("$42"),
    changeTotal: () => update("1043", "$48"),
  };
}

type Context = Pick<StoryContext, "canvasElement" | "step" | "reporting"> & {
  loaded: { order: ReturnType<typeof fixture> };
};

export default {
  title: "Order",
  loaders: [() => ({ order: fixture() })],
  async play({ canvasElement, loaded: { order }, reporting, step }: Context) {
    const page = within(canvasElement);
    await step(openOrder.name, async () => {
      const shipping = () => ({
        started: order.requests.includes("shipping:1043"),
        available: !!page.queryByText("Standard or express")?.checkVisibility(),
      });
      let whileHeld;
      try {
        await userEvent.click(page.getByRole("button", { name: "Open order 1043" }));
        // This fixture answers shipping synchronously. Only the invoice is pending.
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
    await step(updateTotal.name, async () => {
      const note = () => page.getByRole<HTMLInputElement>("textbox", { name: "Delivery note" });
      await userEvent.type(note(), "Leave inside");
      note().setSelectionRange(6, 12);
      const compare = trackEditor(note);
      order.changeTotal();
      await recordStep(reporting, updateTotal, compare(!!page.queryByText("$48")));
      await expect(page.getByText("$48")).toBeVisible();
    });
    await step(approve.name, async () => {
      const observations = [];
      const button = page.getByRole("button", { name: "Approve order" });
      for (const _ of approve.steps) {
        const displayed = page.getByRole("heading").textContent?.split(" ").at(-1);
        await userEvent.click(button);
        observations.push({ displayed, effects: [...order.approvals] });
      }
      await recordStep(reporting, approve, observations);
    });
  },
};

export const Original = {
  render: (_args: unknown, { loaded }: Context) => reviewOrder(loaded.order.service, "original"),
};
export const LateDisplay = {
  render: (_args: unknown, { loaded }: Context) =>
    reviewOrder(loaded.order.service, "late-display"),
};
export const Repaired = {
  render: (_args: unknown, { loaded }: Context) => reviewOrder(loaded.order.service, "repaired"),
};
