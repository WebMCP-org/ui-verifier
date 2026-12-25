import { memoModel, type Scope } from "../react/projection.ts";
import { checkReuse, type Reuse } from "../react/reuse.ts";
import { certify, fin, indexOf, sha256, valuation } from "./proof.ts";

function formula(expr: Reuse): string {
  switch (expr.op) {
    case "constant":
      return expr.value ? "true" : "false";
    case "compare":
      return `(${expr.changed ? "" : "!"}_facts ${fin(expr.index)})`;
    case "and":
      return `(${formula(expr.left)} && ${formula(expr.right)})`;
    case "or":
      return `(${formula(expr.left)} || ${formula(expr.right)})`;
  }
}

/** Check reuse over independent strict-equality bits for the selected bindings. */
export function proveMemo(text: string, subject: string, scope: Scope = "direct-bindings") {
  const model = memoModel(text, scope);
  const { props, bindings, reuse } = model;
  const finding = checkReuse(model);
  const propIndex = (name: string) => indexOf(props, name);
  const observed = [...new Set(bindings.map(({ prop }) => propIndex(prop)))];
  let statement = "Safe reuse observed :=\n  sound reuse observed";
  if (finding.outcome === "fail") {
    const { changed, conflicts } = finding.witness;
    const [first] = conflicts;
    if (!first) throw new Error("Expected a conflicting input.");
    const facts = valuation(changed.map(propIndex));
    statement = `¬ Safe reuse observed :=\n  refute reuse observed ${facts} ${fin(propIndex(first.prop))}`;
  }
  return certify({ subject, sourceSha256: sha256(text), scope, reuse, observed, finding }, [
    "open Memo",
    `def reuse (_facts : Facts ${props.length}) : Bool := ${formula(reuse)}`,
    `def observed : List (Fin ${props.length}) := [${observed.map(fin).join(", ")}]`,
    "theorem verdict : " + statement + " (by decide +kernel)",
  ]);
}
