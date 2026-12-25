import * as React from "react";

/** Submit the visible order quantity through a hidden field. */
export function Cart({
  stale,
}: {
  /** Reproduce the stale form entry after resetting the visible count. */
  stale: boolean;
}) {
  const [quantity, setQuantity] = React.useState(0);
  const [entry, setEntry] = React.useState(0);
  function change(next: number) {
    const accepted = Math.min(2, Math.max(0, next));
    setQuantity(accepted);
    setEntry(accepted);
  }
  return (
    <form
      onReset={() => {
        setQuantity(0);
        if (!stale) setEntry(0);
      }}
    >
      <fieldset>
        <legend>Items</legend>
        <button type="button" id="decrease" onClick={() => change(quantity - 1)}>
          Decrease
        </button>
        <input type="text" aria-label="Quantity" size={3} value={quantity} readOnly />
        <input type="hidden" name="quantity" value={entry} />
        <button type="button" id="increase" onClick={() => change(quantity + 1)}>
          Increase
        </button>
      </fieldset>
    </form>
  );
}
