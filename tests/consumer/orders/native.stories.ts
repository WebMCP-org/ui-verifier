import { fixed, stale, type Action } from "./counter.ts";

class OrderQuantity extends HTMLElement {
  static formAssociated = true;
  static observedAttributes = ["stale"];
  #state = { quantity: 0, stored: 0, disabled: false };
  #internals = this.attachInternals();

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<button type="button" id="decrease">Decrease</button>
      <input type="text" readonly aria-label="Quantity" size="3" value="0">
      <button type="button" id="increase">Increase</button>
      <button type="button" id="review">Review</button>`;
    const review = root.querySelector("#review")!;
    review.addEventListener("click", () => {
      review.dispatchEvent(
        new CustomEvent("order-review", { bubbles: true, composed: !this.hasAttribute("stale") }),
      );
    });
    root.querySelector("#decrease")!.addEventListener("click", () => this.#act("decrement"));
    root.querySelector("#increase")!.addEventListener("click", () => this.#act("increment"));
    this.#internals.setFormValue("0");
  }
  connectedCallback() {
    this.attributeChangedCallback();
  }
  attributeChangedCallback() {
    const root = this.shadowRoot!;
    root.querySelector("slot")?.remove();
    if (!this.hasAttribute("stale")) {
      const slot = document.createElement("slot");
      slot.name = "help";
      root.append(slot);
    }
  }
  formDisabledCallback(disabled: boolean) {
    this.#act(disabled ? "disable" : "enable");
  }
  formResetCallback() {
    this.#act("reset");
  }
  #act(action: Action) {
    const transition = this.hasAttribute("stale") ? stale : fixed;
    this.#state = transition(this.#state, action);
    const { quantity, stored, disabled } = this.#state;
    this.shadowRoot!.querySelector("input")!.value = String(quantity);
    for (const control of this.shadowRoot!.querySelectorAll("button, input")) {
      control.toggleAttribute("disabled", disabled);
    }
    this.#internals.setFormValue(String(stored));
  }
}
if (!customElements.get("order-quantity")) customElements.define("order-quantity", OrderQuantity);

export default { title: "Order", component: "order-quantity" };
function order(stale: boolean) {
  const form = document.createElement("form");
  form.innerHTML = `<fieldset>
    <legend>Items</legend>
    <order-quantity name="quantity"><span slot="help">Up to two items</span></order-quantity>
  </fieldset>`;
  // A declared element can be present in markup without its definition being loaded.
  if (stale) form.append(document.createElement("order-note"));
  form.querySelector("order-quantity")!.toggleAttribute("stale", stale);
  return form;
}
export const Original = { render: () => order(true) };
export const Repaired = { render: () => order(false) };
