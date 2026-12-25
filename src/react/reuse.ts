/** A bit records whether the previous and next value differ under strict equality. */
export type Reuse =
  | { op: "constant"; value: boolean }
  | { op: "compare"; index: number; changed: boolean }
  | { op: "and" | "or"; left: Reuse; right: Reuse };

function evaluate(expr: Reuse, mask: number): boolean {
  switch (expr.op) {
    case "constant":
      return expr.value;
    case "compare":
      return Boolean(mask & (1 << expr.index)) === expr.changed;
    case "and":
      return evaluate(expr.left, mask) && evaluate(expr.right, mask);
    case "or":
      return evaluate(expr.left, mask) || evaluate(expr.right, mask);
  }
}

export interface Binding {
  prop: string;
  use: string;
  line: number;
  column: number;
}

export interface ReuseModel {
  component: string;
  props: string[];
  bindings: Binding[];
  reuse: Reuse;
}

export const maxProps = 16;

function earlier(candidate: number, current: number) {
  // At equal cardinality the first differing declaration wins, even if the
  // other mask has a lower numeric value (e.g. [a, d] precedes [b, c]).
  const difference = candidate ^ current;
  return (candidate & (difference & -difference)) !== 0;
}

/** Exhaustive for predicates over equality bits. This says nothing about parent reachability. */
export function checkReuse({ component, props, bindings, reuse }: ReuseModel) {
  const patterns = 2 ** props.length;
  const observed = bindings.reduce((mask, { prop }) => mask | (1 << props.indexOf(prop)), 0);
  let reusePatterns = 0;
  let unsafePatterns = 0;
  let witness = 0;
  let fewest = Infinity;
  for (let mask = 0; mask < patterns; mask++) {
    if (!evaluate(reuse, mask)) continue;
    reusePatterns++;
    if (!(mask & observed)) continue;
    unsafePatterns++;
    let size = 0;
    for (let bits = mask; bits; bits &= bits - 1) size++;
    if (size < fewest || (size === fewest && earlier(mask, witness))) {
      witness = mask;
      fewest = size;
    }
  }

  const checked = {
    component,
    props,
    bindings,
    assumptions: [
      "Plain immutable props matching the declared types and standard React memo semantics.",
      "Prop changes are independent. A parent may never supply a particular pair.",
    ],
    coverage: { patterns, reusePatterns, unsafePatterns },
  };
  if (!unsafePatterns) {
    return {
      ...checked,
      outcome: "pass" as const,
      summary: reusePatterns
        ? "Every permitted reuse preserves the checked bindings."
        : "Vacuous pass. The comparator never permits reuse.",
    };
  }
  const changed = props.filter((_, index) => witness & (1 << index));
  const conflicts = bindings.filter(({ prop }) => changed.includes(prop));
  const [first] = conflicts;
  if (!first) throw new Error("Unsafe reuse has no conflicting binding.");
  const { prop, use, line, column } = first;
  return {
    ...checked,
    outcome: "fail" as const,
    summary: `Reuse can retain the old ${prop} in ${use} at ${line}:${column}. Check the comparator or use React's default comparison.`,
    witness: { changed, conflicts },
  };
}
