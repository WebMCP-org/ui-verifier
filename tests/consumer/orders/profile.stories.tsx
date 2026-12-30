import { Profiler, useSyncExternalStore, type ReactNode } from "react";
import type { StoryContext } from "storybook/internal/types";
import { expect, userEvent, within } from "storybook/test";
import { recordStep, trackCommits, trackEditor } from "@mcp-b/ui-verifier/storybook/screen";
import { edit, limit } from "./profile-plan.ts";
import "./review-order.css";

function fixture() {
  const listeners = new Set<() => void>();
  let total = "$42";
  return {
    observer: trackCommits(limit),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read: () => total,
    change() {
      total = "$48";
      for (const listener of listeners) listener();
    },
  };
}
type Order = ReturnType<typeof fixture>;
type Context = Pick<StoryContext, "canvasElement" | "step" | "reporting"> & {
  loaded: { order: Order };
};

function Note({ order }: { order: Order }) {
  return (
    <Profiler id={limit.region} onRender={order.observer.onRender}>
      <label>
        Delivery note <input type="text" autoComplete="off" />
      </label>
    </Profiler>
  );
}

function Invoice({ order, children }: { order: Order; children?: ReactNode }) {
  const total = useSyncExternalStore(order.subscribe, order.read);
  return (
    <main className="dispatch">
      <h1>Order 1043</h1>
      <dl>
        <dt>Invoice total</dt>
        <dd>
          <output aria-label="Invoice total">{total}</output>
        </dd>
      </dl>
      {children ?? <Note order={order} />}
    </main>
  );
}

export default {
  title: "Checkout",
  loaders: [() => ({ order: fixture() })],
  render({ stable }: { stable: boolean }, { loaded: { order } }: Context) {
    return (
      <Profiler id={limit.control} onRender={order.observer.onRender}>
        <Invoice order={order}>{stable ? <Note order={order} /> : undefined}</Invoice>
      </Profiler>
    );
  },
  async play({ canvasElement, loaded: { order }, reporting, step }: Context) {
    const page = within(canvasElement);
    const note = () => page.queryByRole<HTMLInputElement>("textbox", { name: "Delivery note" });
    await step(edit.name, async () => {
      await expect(page.getByText("$42")).toBeVisible();
      const input = page.getByRole<HTMLInputElement>("textbox", { name: "Delivery note" });
      await userEvent.type(input, "Leave inside");
      input.setSelectionRange(6, 12);
      const compare = trackEditor(note);
      const finish = order.observer.begin(note);
      order.change();
      await expect(await page.findByText("$48")).toBeVisible();
      const changed = !page.queryByText("$42");
      const observation = finish(changed);
      await recordStep(reporting, edit, compare(changed));
      await recordStep(reporting, limit, observation);
    });
  },
};

// Both preserve the same input. Only the second passes a stable child into
// the component that subscribes to price changes.
export const ExtraUpdate = { args: { stable: false } };
export const StableNote = { args: { stable: true } };
