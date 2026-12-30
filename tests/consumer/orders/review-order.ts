import "./review-order.css";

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
  let selected = "1042";
  open.onclick = async () => {
    open.textContent = "Open order " + selected;
    selected = selected === "1042" ? "1043" : "1042";
    heading.textContent = selected;
    view.querySelector("input")!.value = "";
    submit.disabled = false;
    submit.textContent = "Approve order";
    invoice.value = "Loading";
    shipping.value = "Loading";
    const amount = service.invoice(selected);
    if (variant === "original") await amount;
    const choices = service.shipping(selected);
    if (variant === "late-display") await amount;
    shipping.value = choices;
    invoice.value = await amount;
  };
  service.onTotal((id, total) => {
    if (id !== selected) return;
    invoice.value = total;
    if (variant === "original") {
      const editor = view.querySelector("input")!;
      editor.replaceWith(editor.cloneNode(true));
    }
  });
  submit.onclick = () => {
    service.approve(selected);
    submit.textContent = "Approval pending";
    if (variant !== "original") submit.disabled = true;
  };
  return view;
}
