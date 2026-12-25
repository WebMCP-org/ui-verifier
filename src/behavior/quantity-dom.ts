import { painted } from "./action-dom.ts";
import type { QuantityDriver } from "./quantity.ts";

export interface QuantityTarget {
  form: string;
  name: string;
  /** If present, look for the public controls inside this element's open shadow root. */
  host?: string;
  input: string;
  increment: string;
  decrement: string;
}

/** Bind to public UI only. Changing the fieldset exercises the browser's real disabled algorithm. */
export function quantityDriver(
  canvas: HTMLElement,
  target: QuantityTarget,
  signal: AbortSignal,
): QuantityDriver {
  const candidate = canvas.querySelector(target.form);
  const form = candidate instanceof HTMLFormElement ? candidate : undefined;
  const fieldset = form?.querySelector("fieldset");
  const host = target.host ? form?.querySelector(target.host) : undefined;
  const root = target.host ? host?.shadowRoot : form;
  let observed = Boolean(form && fieldset && root && (!host || window.ElementInternals));
  const settle = async () => {
    await painted(signal);
    await painted(signal);
  };
  return {
    async start() {
      if (!observed || !form || !fieldset) return;
      signal.throwIfAborted();
      fieldset.disabled = false;
      form.reset();
      await settle();
    },
    async act(action) {
      if (!observed || !form || !fieldset) return;
      signal.throwIfAborted();
      if (action === "disable" || action === "enable") fieldset.disabled = action === "disable";
      else if (action === "reset") form.reset();
      else {
        const button = root?.querySelector<HTMLElement>(target[action]);
        if (!button) observed = false;
        else button.click();
      }
      await settle();
    },
    async read() {
      const input = root?.querySelector<HTMLInputElement>(target.input);
      if (!observed || !input || !form || !input.getClientRects().length || !input.value.trim())
        return;
      const quantity = Number(input.value);
      if (!Number.isFinite(quantity)) return;
      const entries = new FormData(form)
        .getAll(target.name)
        .map((value) =>
          typeof value === "string" && /^[012]$/.test(value) ? value : "<unexpected>",
        );
      return { quantity, disabled: input.matches(":disabled"), entries };
    },
    async dispose() {
      if (fieldset) fieldset.disabled = false;
      form?.reset();
    },
  };
}
