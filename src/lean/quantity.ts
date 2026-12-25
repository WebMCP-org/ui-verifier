import {
  checkQuantityModel,
  quantityActions,
  type Action,
  type Transition,
} from "../behavior/quantity.ts";
import { certify } from "./proof.ts";

function level(n: number) {
  switch (n) {
    case 0:
      return ".zero";
    case 1:
      return ".one";
    case 2:
      return ".two";
    default:
      throw new Error("The proof model requires levels 0, 1 or 2.");
  }
}

// Observe each valid predecessor and action once. Both checkers then consume
// the same immutable snapshot, even if a callback returns a recycled object.
function snapshot(step: Transition) {
  function sample(quantity: number, disabled: boolean, action: Action) {
    const before = Object.freeze({ quantity, stored: quantity, disabled });
    const next = step(before, action);
    const after = { quantity: next.quantity, stored: next.stored, disabled: next.disabled };
    if (typeof after.disabled !== "boolean") throw new Error("Invalid disabled flag.");
    return { before, action, after };
  }
  return [0, 1, 2].flatMap((q) =>
    [false, true].flatMap((d) => quantityActions.map((a) => sample(q, d, a))),
  );
}

/** Prove trace safety, or replay the reported failing trace, for a deterministic
 * quantity model. Only the captured table is checked by Lean. */
export function proveQuantityModel(step: Transition, subject: string) {
  const table = snapshot(step);
  const rows = table.map(
    ({ before, action, after }) =>
      `  | ${level(before.quantity)}, ${before.disabled}, .${action} => ⟨${level(after.quantity)}, ${level(after.stored)}, ${after.disabled}⟩`,
  );
  const finding = checkQuantityModel((state, action) => {
    const row = table.find(
      ({ before, action: a }) =>
        a === action &&
        state.quantity === before.quantity &&
        state.stored === before.stored &&
        state.disabled === before.disabled,
    );
    if (!row) throw new Error("Missing quantity transition.");
    return row.after;
  });
  let statement: string;
  if (finding.outcome === "pass" && finding.coverage?.transitions === rows.length) {
    statement =
      "Safe table := by\n  apply sound\n  intro q d a\n  cases q <;> cases d <;> cases a <;> decide +kernel";
  } else if (finding.outcome === "fail" && finding.steps?.length) {
    const trace = finding.steps.map((name) => {
      const action = quantityActions.find((a) => a === name);
      if (!action) throw new Error("Unknown quantity action.");
      return "." + action;
    });
    statement = `¬ Safe table :=\n  refute table [${trace.join(", ")}] (by decide +kernel)`;
  } else throw new Error("Incomplete quantity evidence.");
  return certify({ subject, table, finding }, [
    "open Quantity",
    "def table : Table",
    ...rows,
    "theorem verdict : " + statement,
  ]);
}
