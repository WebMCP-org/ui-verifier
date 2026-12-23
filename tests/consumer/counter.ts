export type Action = "increment" | "decrement" | "disable" | "enable" | "reset";
export interface State {
  quantity: number;
  stored: number;
  disabled: boolean;
}

export function fixed(state: State, action: Action): State {
  if (action === "disable" || action === "enable")
    return { ...state, disabled: action === "disable" };
  if (action === "reset") return { quantity: 0, stored: 0, disabled: state.disabled };
  if (state.disabled) return state;
  const quantity = Math.max(0, Math.min(2, state.quantity + (action === "increment" ? 1 : -1)));
  return { ...state, quantity, stored: quantity };
}

export function stale(state: State, action: Action): State {
  return action === "reset" ? { ...state, quantity: 0 } : fixed(state, action);
}
