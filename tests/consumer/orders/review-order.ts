import "./review-order.css";
import { isCurrent } from "./invoice.ts";

export interface OrderService {
  invoice(id: string): Promise<string>;
  shipping(id: string): string;
  approve(id: string): void;
  onTotal(update: (id: string, total: string) => void): void;
}

// All variants use the same screen. The fault switches belong to this example.
export function reviewOrder(
  service: OrderService,
  variant: "original" | "late-display" | "repaired",
  accept = isCurrent,
) {
  const view = document.createElement("main");
  view.className = "dispatch";
  view.innerHTML = `
    <header>
      <h1>Order <span>1042</span></h1>
      <button type="button">Open order 1043</button>
    </header>
    <dl>
      <dt>Shipping</dt><dd><output aria-label="Shipping">Standard</output></dd>
      <dt>Invoice total</dt><dd><output aria-label="Invoice total">$36</output></dd>
    </dl>
    <label>Delivery note <input type="text" autocomplete="off"></label>
    <button type="button">Approve order</button>
  `;
  const heading = view.querySelector("span")!;
  const open = view.querySelector("button")!;
  const submit = view.querySelector<HTMLButtonElement>("main > button")!;
  const invoice = view.querySelector<HTMLOutputElement>('[aria-label="Invoice total"]')!;
  const shipping = view.querySelector<HTMLOutputElement>('[aria-label="Shipping"]')!;
  let sequence = 0;
  let active = { record: "1042", request: "initial" };
  open.onclick = async () => {
    open.textContent = "Open order " + active.record;
    const visit = {
      record: active.record === "1042" ? "1043" : "1042",
      request: "visit " + ++sequence,
    };
    active = visit;
    heading.textContent = visit.record;
    view.querySelector("input")!.value = "";
    submit.removeAttribute("aria-disabled");
    submit.textContent = "Approve order";
    invoice.setAttribute("aria-busy", "true");
    invoice.value = "Loading";
    shipping.value = "Loading";
    const amount = service.invoice(visit.record);
    if (variant === "original") await amount;
    const choices = service.shipping(visit.record);
    if (variant === "late-display") await amount;
    if (accept(active, visit)) shipping.value = choices;
    const total = await amount;
    if (accept(active, visit)) {
      invoice.value = total;
      invoice.removeAttribute("aria-busy");
    }
  };
  service.onTotal((id, total) => {
    if (id !== active.record) return;
    invoice.value = total;
    if (variant === "original") {
      const editor = view.querySelector("input")!;
      editor.replaceWith(editor.cloneNode(true));
    }
  });
  submit.onclick = () => {
    // Keep focus on the pending action. aria-disabled still allows click events.
    if (submit.ariaDisabled === "true") return;
    if (variant !== "original") submit.ariaDisabled = "true";
    submit.textContent = "Approval pending";
    service.approve(active.record);
  };
  return view;
}
