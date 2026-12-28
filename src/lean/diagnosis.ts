import { diagnosisTable, type DiagnosisGroup, type DiagnosisCase } from "../policy/diagnosis.ts";
import { certify } from "./proof.ts";

function encode({ scenario, defects, readings }: DiagnosisCase) {
  const results = readings.map((r) => `⟨${r.check}, ${r.coverage}, ${r.cause}⟩`);
  return `⟨${scenario}, [${defects.join(", ")}], [${results.join(", ")}]⟩`;
}

/** Prove or refute classification on the complete captured table. If two
 * different defect sets have identical readings, also prove impossibility
 * of exact diagnosis from those readings. Absence of a witness is neutral. */
export function proveDiagnosis(subject: string, groups: readonly DiagnosisGroup[]) {
  const model = diagnosisTable(groups);
  const rows = model.cases.map(encode);
  const { misclassified, collision } = model.finding;
  const claim = misclassified === undefined ? "Correct observed" : "¬ Correct observed";
  const proof =
    misclassified === undefined
      ? "sound (by decide +kernel)"
      : `refute ${rows[misclassified]} (by decide +kernel)`;
  const verdict = collision
    ? `(${claim}) ∧ ¬ Identifiable observed := ⟨${proof}, collision ${rows[collision[0]]} ${rows[collision[1]]} (by decide +kernel)⟩`
    : `${claim} := ${proof}`;
  return certify(
    { subject, ...model },
    [
      "open Diagnosis",
      "set_option maxRecDepth 4096",
      "set_option maxHeartbeats 900000",
      `def observed : List Case := [\n  ${rows.join(",\n  ")}\n]`,
      "theorem verdict : " + verdict,
    ],
    "Diagnosis.lean",
  );
}
