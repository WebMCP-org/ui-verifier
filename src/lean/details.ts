import { type Visit, detailContract } from "../behavior/details.ts";
import { snapshotVisits } from "../behavior/visits.ts";
import type { Finding } from "../policy/report.ts";
import { certify, fin } from "./proof.ts";

export type DetailGate = (current: Readonly<Visit>, incoming: Readonly<Visit>) => boolean;

/** Capture the consumer's actual accept/reject decision once per ordered pair.
 * The proof quantifies over finite schedules of these request keys only. */
export function proveDetailGate(subject: string, visits: readonly Visit[], accept: DetailGate) {
  const keys = snapshotVisits(visits);
  let mismatch: { current: number; incoming: number } | undefined;
  const table = keys.map((active, current) =>
    keys.map((delivery, incoming) => {
      // Distinct objects even for a matching request. Identity is in the key.
      const answer = accept(Object.freeze({ ...active }), Object.freeze({ ...delivery }));
      if (typeof answer !== "boolean") throw new Error("The reply decision must be boolean.");
      // Prefer a witness that replays in the supplied visit order when possible.
      if (
        answer !== (current === incoming) &&
        (!mismatch || (mismatch.incoming > mismatch.current && incoming <= current))
      )
        mismatch = { current, incoming };
      return answer;
    }),
  );
  const base = {
    subject,
    method: "model",
    ruleId: "AS03",
    contract: detailContract,
    scope: "fresh selections and replies over a finite table of request keys",
    coverage: { requests: keys.length, pairs: keys.length ** 2 },
    assumptions: [
      "Each selection clears the visible detail. Delivery replaces it only when accepted. Cancellation does not change the view.",
      "The decision depends only on the two declared request identities. A new visit has a new key.",
    ],
  } as const;
  let finding: Finding;
  let verdict: string;
  if (mismatch) {
    const { current, incoming } = mismatch;
    const active = keys[current]!;
    const older = keys[incoming]!;
    const missing = current === incoming;
    finding = {
      ...base,
      outcome: "fail",
      summary: missing
        ? "The current reply was rejected."
        : "An earlier reply can replace the current detail.",
      steps: [
        "Open " + older.record + " (" + older.request + ")",
        ...(!missing ? ["Open " + active.record + " (" + active.request + ")"] : []),
        "Deliver " + older.request,
      ],
      expected: missing ? active.request : "pending",
      observed: missing ? "pending" : older.request,
      witness: mismatch,
    };
    verdict =
      "¬ Safe captured := refute captured " +
      fin(current) +
      " " +
      fin(incoming) +
      " (by decide +kernel)";
  } else {
    finding = {
      ...base,
      outcome: "pass",
      summary: "Only the current request can supply its detail in every modeled schedule.",
    };
    verdict = "Safe captured := sound captured (by decide +kernel)";
  }
  return certify(
    { subject, visits: keys, table, finding },
    [
      "open Details",
      "def answers : List (List Bool) := " + JSON.stringify(table),
      "def captured : Gate " +
        keys.length +
        " := fun c r => ((answers[c.val]?.getD [])[r.val]?).getD false",
      "theorem verdict : " + verdict,
    ],
    "Details.lean",
  );
}
