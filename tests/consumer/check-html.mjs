import assert from "node:assert/strict";
import { compareStories } from "@mcp-b/ui-verifier/comparison";
import { planPairs } from "@mcp-b/ui-verifier/calibration/pairs";
import { diagnosisTable } from "@mcp-b/ui-verifier/calibration/diagnosis";
import { resolvePolicy } from "@mcp-b/ui-verifier/policy";
import { checkActionTrace } from "@mcp-b/ui-verifier/behavior/actions";
import { proposeJsxComposition } from "@mcp-b/ui-verifier/composition/jsx";
import { existsSync, readFileSync } from "node:fs";
import preset from "./orders/policy.ts";
if (process.argv[2]) {
  assert.ok((process.versions.node + ".").startsWith(process.argv[2] + "."), process.version);
}
const manifest = new URL(import.meta.resolve("@mcp-b/ui-verifier/package.json"));
const metadata = JSON.parse(readFileSync(manifest, "utf8"));
assert.equal(metadata.name, "@mcp-b/ui-verifier");
assert.equal(metadata.publishConfig.access, "public");
assert.equal(metadata.license, "MIT");
assert.ok(existsSync(new URL("./LICENSE", manifest)));
assert.ok(!existsSync(new URL("./src", manifest)));
assert.ok(!existsSync(new URL("./tests", manifest)));
for (const [subpath, target] of Object.entries(metadata.exports)) {
  const name = subpath.replace(/^\./, metadata.name);
  const path = import.meta.resolve(name);
  assert.ok(existsSync(new URL(path)), name);
  if (typeof target === "object") assert.ok(existsSync(new URL(target.types, manifest)), name);
}
for (const peer of ["playwright", "react", "vite", "storybook", "vitest"])
  assert.throws(() => import.meta.resolve(peer), { code: "ERR_MODULE_NOT_FOUND" });
assert.equal(typeof planPairs, "function");
assert.equal(typeof diagnosisTable, "function");
assert.equal(
  compareStories({
    signals: ["tree"],
    observations: ["a", "b"].map((id) => ({ id, samples: [[id], [id]] })),
  }).unresolved,
  0,
);
const plan = { records: ["order"], steps: [{ action: "submit", target: "order" }] };
assert.equal(
  checkActionTrace("cart", plan, [{ displayed: "order", effects: ["order", "order"] }]).outcome,
  "fail",
);
const cart = proposeJsxComposition("function Cart(){ return <Form><Submit/></Form> }", "Cart");
assert.equal(cart.occurrences[1].owner, "Form");
const policy = resolvePolicy(preset);
assert.equal(policy.engineVersion, metadata.version);
assert.ok(policy.rules.RC01.locked);
assert.equal(policy.rules.RC01.origins.definition, "ui-verifier@" + policy.engineVersion);
assert.throws(
  () => resolvePolicy({ name: "app", version: "1", extends: [preset], rules: { RC01: "off" } }),
  /locked/,
);
