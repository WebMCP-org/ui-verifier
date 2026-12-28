import { isStringList, records } from "../json.ts";
import type { Outcome } from "../policy/report.ts";
import { certify, fin } from "./proof.ts";

export interface AssignmentPlan {
  choices: readonly string[];
  slots: readonly { id: string; expected: string }[];
}

export interface AssignmentTrial {
  slot: string;
  /** The actual choice read back after substitution. */
  choice: string;
  outcome: Outcome;
}

function names(values: readonly string[]) {
  return (
    isStringList(values) &&
    values.every((id) => id.trim().length && id.trim() === id) &&
    new Set(values).size === values.length
  );
}

/** Check the captured table, assuming one independent choice per named slot.
 * Complete tables can disprove the claim. Partial tables cannot prove either side. */
export function proveAssignments(
  subject: string,
  plan: AssignmentPlan,
  trials: readonly AssignmentTrial[],
) {
  const { choices, slots } = plan;
  if (
    !names(choices) ||
    choices.length < 2 ||
    !records(slots) ||
    !slots.length ||
    !names(slots.map((slot) => slot.id)) ||
    slots.some(({ expected }) => !choices.includes(expected))
  )
    throw new Error("Specify distinct slots, at least two choices and one known target per slot.");
  const bySlot = new Map(slots.map((slot) => [slot.id, new Map<string, boolean>()]));
  if (!records(trials) || trials.length !== slots.length * choices.length)
    throw new Error("Expected a complete assignment table.");
  for (const { slot, choice, outcome } of trials) {
    const row = bySlot.get(slot);
    if (
      !row ||
      row.has(choice) ||
      !choices.includes(choice) ||
      (outcome !== "pass" && outcome !== "fail")
    )
      throw new Error("Unexpected, repeated or inconclusive assignment trial.");
    row.set(choice, outcome === "pass");
  }

  let witness: { slot: number; choice: number } | undefined;
  const table = slots.map(({ id, expected }, slot) => {
    const outcomes = choices.map((value, choice) => {
      const pass = bySlot.get(id)?.get(value);
      if (pass === undefined) throw new Error("Missing assignment trial.");
      if (pass !== (expected === value)) witness ??= { slot, choice };
      return pass;
    });
    return { expected: choices.indexOf(expected), outcomes };
  });
  const rows = table.map((row) => `⟨${row.expected}, [${row.outcomes.join(", ")}]⟩`);
  const verdict = witness
    ? `¬ Adequate width rows := refute ${fin(witness.slot)} ${fin(witness.choice)} (by unfold Passes; decide +kernel)`
    : "Adequate width rows := sound (by decide +kernel)";
  const finding = {
    outcome: witness ? ("fail" as const) : ("pass" as const),
    coverage: { slots: slots.length, choices: choices.length, trials: trials.length },
    witness: witness && { slot: slots[witness.slot]?.id, choice: choices[witness.choice] },
  };
  return certify({ subject, plan, table, finding }, [
    "open Assignments",
    `def width : Nat := ${choices.length}`,
    `def rows : List Row := [\n  ${rows.join(",\n  ")}\n]`,
    "theorem verdict : " + verdict,
  ]);
}
