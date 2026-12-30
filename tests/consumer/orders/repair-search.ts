import { counter, sources, type Edit, type Writes } from "./counter.ts";

export interface Example {
  steps: Edit[];
  displayed: number;
  submitted: string;
}

export function predict(writes: Writes, steps: Edit[]) {
  return steps.reduce(counter(writes), { quantity: 0, stored: 0, disabled: false });
}

/** Change only the write that produced the newest disagreement. Try the
 * simplest expression first and retain every earlier counterexample. */
export function propose(writes: Writes, examples: Example[]) {
  const edit = examples.at(-1)?.steps.at(-1);
  if (!edit) throw new Error("No failing edit to repair.");
  for (const source of sources) {
    if (writes[edit] === source) continue;
    const candidate = { ...writes, [edit]: source };
    if (examples.every(({ steps, displayed }) => predict(candidate, steps).stored === displayed))
      return candidate;
  }
  throw new Error("No permitted write fits the observed examples.");
}
