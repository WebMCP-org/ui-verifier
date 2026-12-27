import { compareStories, type ComparisonInput } from "../health/signals.ts";
import { certify, fin, sha256 } from "./proof.ts";

/** Check the exact characterization on the projected, repeatable differences.
 * Browser capture, equality and grouping are part of the trusted input. */
export function proveComparison(subject: string, input: ComparisonInput) {
  const { groups, minimal, signals, stories, pairs, repeats, unresolved } = compareStories(input);
  if (signals.length > 8) throw new Error("Use up to eight signals for a Lean comparison proof.");
  const rows = groups.map((group) => group.indices);
  const matrix = (values: number[][]) =>
    "[" + values.map((row) => "[" + row.map(fin).join(", ") + "]").join(", ") + "]";
  const type = `List (List (Fin ${signals.length}))`;
  const finding = { stories, pairs, repeats, unresolved, minimal };
  return certify(
    {
      subject,
      signals,
      rows,
      finding,
      observationsSha256: sha256(JSON.stringify(input.observations)),
    },
    [
      "open ScreenEvidence",
      "set_option maxHeartbeats 900000",
      `def differences : ${type} := ${matrix(rows)}`,
      `def alternatives : ${type} := ${matrix(minimal)}`,
      "theorem verdict : (∀ chosen, Separates differences chosen ↔ ContainsBasis alternatives chosen) ∧",
      "    Essential differences alternatives := ⟨sound (by decide +kernel), by unfold Essential; decide +kernel⟩",
    ],
    "Comparison.lean",
  );
}
