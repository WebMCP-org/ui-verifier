import type { Action, Transition } from "@mcp-b/ui-verifier/behavior/quantity";

export type { Action };
export type Edit = Exclude<Action, "disable" | "enable">;
export const sources = ["zero", "previous", "next"] as const;
export type Writes = Record<Edit, (typeof sources)[number]>;

export const original: Writes = { increment: "next", decrement: "next", reset: "previous" };
export const repaired: Writes = { increment: "next", decrement: "next", reset: "zero" };

/** The Storybook controls select what goes into the hidden form field.
 * The visible counter and its limits stay the same for every configuration. */
export function counter(writes: Writes): Transition {
  return (state, action) => {
    if (action === "disable" || action === "enable")
      return { ...state, disabled: action === "disable" };
    if (state.disabled && action !== "reset") return state;
    const quantity =
      action === "reset"
        ? 0
        : Math.max(0, Math.min(2, state.quantity + (action === "increment" ? 1 : -1)));
    const value = { zero: 0, previous: state.stored, next: quantity };
    return { ...state, quantity, stored: value[writes[action]] };
  };
}

export const fixed = counter(repaired);
export const stale = counter(original);
