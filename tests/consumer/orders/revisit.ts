import type { DetailObservation, DetailEvent } from "@mcp-b/ui-verifier/behavior/details";
import type { OrderService } from "./review-order.ts";

// Match a rendered amount to a unique response, independently of the
// record selected in the component and the decision it made at delivery.
export const visits = [
  { request: "visit 1", record: "1043", total: "$42" },
  { request: "visit 2", record: "1042", total: "$36" },
  { request: "visit 3", record: "1043", total: "$48" },
];

export function revisit() {
  let index = 0;
  const pending = new Map<string, { record: string; release: () => void }>();
  const service: OrderService = {
    invoice(id) {
      const value = visits[index++];
      if (!value) throw new Error("Unexpected invoice request.");
      const deferred = Promise.withResolvers<string>();
      pending.set(value.request, { record: id, release: () => deferred.resolve(value.total) });
      return deferred.promise;
    },
    shipping: (id) => (id === "1043" ? "Standard or express" : "Standard"),
    approve() {},
    onTotal() {},
  };
  async function run(
    root: HTMLElement,
    events: readonly DetailEvent[],
    open: (id: string) => Promise<void>,
    onEvent?: (event: DetailEvent) => Promise<void>,
  ) {
    const observations: DetailObservation[] = [];
    try {
      for (const event of events) {
        if (event.type === "open") await open(event.record);
        const entry = pending.get(event.request);
        let observed: DetailEvent | undefined;
        if (entry && event.type === "open")
          observed = { type: "open", record: entry.record, request: event.request };
        if (entry && event.type === "reply") {
          pending.delete(event.request);
          entry.release();
          observed = { type: "reply", request: event.request };
          // The component awaits the fixture promise and commits synchronously.
          await Promise.resolve();
        }
        const heading = root.querySelector("h1");
        const output = root.querySelector<HTMLOutputElement>('[aria-label="Invoice total"]');
        const amount = output?.checkVisibility() ? output.value : undefined;
        observations.push({
          event: observed,
          selected: heading?.checkVisibility() ? heading.textContent.split(" ").at(-1) : undefined,
          detail: amount === "Loading" ? null : visits.find((v) => v.total === amount)?.request,
        });
        if (observed && onEvent) await onEvent(observed);
      }
      return observations;
    } finally {
      for (const entry of pending.values()) entry.release();
    }
  }
  return { service, run };
}
