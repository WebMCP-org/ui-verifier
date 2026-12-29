import * as React from "react";
import { counter, type Writes } from "./counter.ts";

/** Submit the visible order quantity through a hidden field. */
export function Cart(writes: Writes) {
  const [{ quantity, stored }, dispatch] = React.useReducer(counter(writes), {
    quantity: 0,
    stored: 0,
    disabled: false,
  });
  return (
    <form onReset={() => dispatch("reset")}>
      <fieldset>
        <legend>Items</legend>
        <button type="button" id="decrease" onClick={() => dispatch("decrement")}>
          Decrease
        </button>
        <input type="text" aria-label="Quantity" size={3} value={quantity} readOnly />
        <input type="hidden" name="quantity" value={stored} />
        <button type="button" id="increase" onClick={() => dispatch("increment")}>
          Increase
        </button>
      </fieldset>
    </form>
  );
}
