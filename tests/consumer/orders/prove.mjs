import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { proveCompositionStates, proveJsxComposition } from "@mcp-b/ui-verifier/lean/composition";
import { proveQuantityModel } from "@mcp-b/ui-verifier/lean/quantity";
import { proveDetailGate } from "@mcp-b/ui-verifier/lean/details";
import { cart } from "./composition.ts";
import { isCurrent } from "./invoice.ts";
import { invoiceSummary, waiting, settled } from "./screen-plan.ts";
import { visits } from "./revisit.ts";
import { fixed, stale } from "./counter.ts";

const source = readFileSync(cart.file, "utf8");
const proofs = {
  summary: proveCompositionStates("Invoice summary", invoiceSummary, [
    { id: "loading", meaning: "pending", facts: waiting.contract.facts },
    { id: "total", meaning: "ready", facts: settled.contract.facts },
  ]),
  cart: proveJsxComposition(source, cart.file, cart.contract),
  repaired: proveQuantityModel(fixed, "counter.ts#fixed"),
  original: proveQuantityModel(stale, "counter.ts#stale"),
  invoice: proveDetailGate("invoice.ts#isCurrent", visits, isCurrent),
  recordOnly: proveDetailGate(
    "Match only the order number",
    visits,
    (a, b) => a.record === b.record,
  ),
};
assert.equal(proofs.invoice.evidence.input.finding.outcome, "pass");
const staleInvoice = proofs.recordOnly.evidence.input.finding;
assert.equal(staleInvoice.outcome, "fail");
assert.deepEqual(staleInvoice.steps, [
  "Open 1043 (visit 1)",
  "Open 1043 (visit 3)",
  "Deliver visit 1",
]);
assert.equal(proofs.summary.evidence.input.finding.outcome, "pass");
assert.equal(proofs.cart.evidence.input.finding.outcome, "pass");
assert.equal(proofs.repaired.evidence.input.finding.outcome, "pass");
const broken = proofs.original.evidence.input.finding;
assert.equal(broken.outcome, "fail");
assert.deepEqual(broken.steps, ["increment", "reset"]);

mkdirSync("proofs", { recursive: true });
for (const [name, { proof, evidence }] of Object.entries(proofs)) {
  writeFileSync(`proofs/${name}.lean`, proof);
  writeFileSync(`proofs/${name}.json`, JSON.stringify(evidence, null, 2) + "\n");
  console.log(`Lean ${evidence.version} · ${name} · ${evidence.input.finding.summary}`);
}
console.log("Original fails after " + broken.steps.join(" → ") + ".");
