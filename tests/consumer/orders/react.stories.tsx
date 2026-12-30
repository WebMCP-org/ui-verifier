import { Cart } from "./Cart";
import { original, repaired, sources } from "./counter.ts";

const entry = { control: "select", options: sources };
export default {
  title: "Order",
  component: Cart,
  argTypes: { increment: entry, decrement: entry, reset: entry },
};
export const Original = { args: original };
export const Repaired = { args: repaired };
