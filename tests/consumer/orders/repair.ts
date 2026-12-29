import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createRepairReview } from "@mcp-b/ui-verifier/repair";
import { repaired } from "./counter.ts";
import { controls, measure } from "./repair-evidence.ts";
import { propose, type Example } from "./repair-search.ts";

const { values } = parseArgs({
  options: {
    fault: { type: "string", multiple: true },
    prove: { type: "boolean", default: false },
  },
});

// Inject a change into the live story arguments, never the checkout.
// The search only gets the damaged settings and observed disagreements.
let writes = { ...repaired };
for (const action of values.fault ?? ["decrement", "reset"]) {
  if (action !== "increment" && action !== "decrement" && action !== "reset")
    throw new Error("Choose increment, decrement or reset.");
  writes[action] = "previous";
}

mkdirSync("results", { recursive: true });
const folder = mkdtempSync("results/repair-");
const save = (file: string, value: unknown) =>
  writeFileSync(join(folder, file), JSON.stringify(value, null, 2) + "\n");
const examples: Example[] = [];
let review: ReturnType<typeof createRepairReview> | undefined;
const stop = new AbortController();
process.once("SIGINT", () => stop.abort());
console.log("Evidence in " + folder);

for (let attempt = 0; ; attempt++) {
  stop.signal.throwIfAborted();
  review?.guard();
  const { witness, evidence, certificate, ...observed } = await measure(
    writes,
    examples,
    values.prove,
  );
  if (certificate) {
    save(attempt + ".proof.json", certificate.evidence);
    writeFileSync(join(folder, attempt + ".lean"), certificate.proof);
  }
  const trial = { writes, witness, evidence, ...observed };
  let decision = "baseline";
  try {
    if (review) decision = review.record(evidence);
    else review = createRepairReview(evidence, controls, () => stop.signal.aborted);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    save(attempt + ".json", { ...trial, decision: "rejected", reason });
    console.error("Rejected trial " + attempt + ". " + reason);
    process.exitCode = 1;
    break;
  }
  save(attempt + ".json", { ...trial, decision });
  console.log(attempt, decision, JSON.stringify(writes));
  if (decision === "accepted") {
    save("accepted.json", writes);
    console.log(
      `Accepted after ${examples.length} counterexample${examples.length === 1 ? "" : "s"}. See ${folder}/accepted.json`,
    );
    break;
  }
  if (decision !== "retry" && decision !== "baseline") throw new Error("Review " + decision);
  assert.ok(witness, "No confirmed browser counterexample to act on.");
  console.log(
    "  " +
      witness.steps.join(" → ") +
      " showed " +
      witness.displayed +
      " and submitted " +
      witness.submitted,
  );
  examples.push(witness);
  writes = propose(writes, examples);
}
