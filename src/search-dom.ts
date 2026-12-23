import { painted } from "./action.ts";
import type { SearchDriver } from "./search.ts";

interface SearchRequest {
  query: string;
  release: string;
  result: string;
  /** Known public fixture value, only a symbolic A or B leaves the frame. */
  value: string;
}

export interface SearchTarget {
  input: string;
  reset: string;
  /** A single container with one child per committed value. Empty after reset. */
  committed: string;
  /** Release buttons are enabled only while the local request is pending. */
  A: SearchRequest;
  B: SearchRequest;
}

export function searchDriver(
  root: HTMLElement,
  target: SearchTarget,
  signal: AbortSignal,
): SearchDriver {
  const unique = <T extends HTMLElement>(selector: string) => {
    const list = root.querySelectorAll<T>(selector);
    return list.length === 1 ? list[0] : undefined;
  };
  const control = (selector: string) => {
    const button = unique<HTMLButtonElement>(selector);
    return button?.getClientRects().length ? button : undefined;
  };
  const pending = (id: "A" | "B") => control(target[id].release)?.disabled === false;
  const commits = () => unique(target.committed)?.children;
  const settle = async () => {
    await painted(signal);
    await painted(signal);
  };
  const reset = control(target.reset);
  let finished = false;
  return {
    async begin(id) {
      signal.throwIfAborted();
      if (
        !reset ||
        reset.disabled ||
        target.A.query === target.B.query ||
        target.A.release === target.B.release ||
        target.A.value === target.B.value ||
        target.A.result === target.B.result
      )
        return false;
      if (id === "A") {
        reset.click();
        await settle();
        if (commits()?.length !== 0) return false;
      }
      const input = unique<HTMLInputElement>(target.input);
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      const request = target[id];
      if (
        !descriptor?.set ||
        !input ||
        input.disabled ||
        !input.getClientRects().length ||
        !control(request.release)?.disabled
      )
        return false;
      input.focus();
      descriptor.set.call(input, request.query);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      return input.value === request.query && pending(id) && pending("A");
    },
    async deliver(id) {
      signal.throwIfAborted();
      const button = control(target[id].release);
      if (!button || button.disabled || !pending("A")) return false;
      button.click();
      await settle();
      return !!control(target[id].release)?.disabled && (id === "A" || pending("A"));
    },
    async visible() {
      const visible = (selector: string) =>
        [...root.ownerDocument.querySelectorAll<HTMLElement>(selector)].some(
          (el) => el.getClientRects().length && el.checkVisibility({ visibilityProperty: true }),
        );
      const first = visible(target.A.result),
        latest = visible(target.B.result);
      return first === latest ? undefined : first ? "A" : "B";
    },
    async commit() {
      const input = unique<HTMLInputElement>(target.input);
      if (!input || input.disabled || !input.getClientRects().length || !commits()) return;
      input.focus();
      for (const key of ["ArrowDown", "Enter"]) {
        signal.throwIfAborted();
        if (commits()?.length) return "premature";
        if (root.ownerDocument.activeElement !== input) return;
        for (const type of ["keydown", "keyup"])
          input.dispatchEvent(
            new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true }),
          );
        await settle();
      }
      const history = commits();
      if (!history) return;
      finished = true;
      if (!history.length) return "none";
      if (history.length !== 1) return "multiple";
      const value = history[0].textContent?.trim();
      return value === target.B.value ? "B" : value === target.A.value ? "A" : undefined;
    },
    async dispose() {
      if (!finished && reset?.isConnected && !signal.aborted) reset.click();
    },
  };
}
