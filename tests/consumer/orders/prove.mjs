import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { proveJsxComposition } from "@mcp-b/ui-verifier/lean/composition";
import { proveQuantityModel } from "@mcp-b/ui-verifier/lean/quantity";
import { cart } from "./composition.ts";
import { fixed, stale } from "./counter.ts";

const source = readFileSync(cart.file, "utf8");
const proofs = {
  cart: proveJsxComposition(source, cart.file, cart.contract),
  repaired: proveQuantityModel(fixed, "counter.ts#fixed"),
  original: proveQuantityModel(stale, "counter.ts#stale"),
};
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
