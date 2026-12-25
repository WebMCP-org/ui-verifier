import { painted } from "./action-dom.ts";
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
      const effects = () => {
        const log = commits();
        if (!log) return;
        const ids: ("A" | "B")[] = [];
        for (const entry of log) {
          const value = entry.textContent?.trim();
          if (value === target.B.value) ids.push("B");
          else if (value === target.A.value) ids.push("A");
          else return;
        }
        return ids;
      };
      const press = async (key: string) => {
        signal.throwIfAborted();
        for (const type of ["keydown", "keyup"])
          input.dispatchEvent(
            new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true }),
          );
        await settle();
      };
      input.focus();
      if (root.ownerDocument.activeElement !== input) return;
      if (!commits()?.length) await press("ArrowDown");
      const before = effects();
      if (!before) return;
      if (before.length) return { before, after: before };
      if (root.ownerDocument.activeElement !== input) return;
      await press("Enter");
      const after = effects();
      if (!after) return;
      finished = true;
      return { before, after };
    },
    async dispose() {
      if (!finished && reset?.isConnected && !signal.aborted) reset.click();
    },
  };
}
