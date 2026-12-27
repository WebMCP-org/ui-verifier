import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { proveCompositionStates, proveJsxComposition } from "@mcp-b/ui-verifier/lean/composition";
import { proveMemo } from "@mcp-b/ui-verifier/lean/memo";

const sha = (text) => createHash("sha256").update(text).digest("hex");
function check({ proof, evidence }, expected) {
  assert.equal(evidence.input.finding.outcome, expected);
  assert.equal(sha(JSON.stringify(evidence.input)), evidence.revision);
  assert.equal(sha(proof), evidence.proofSha256);
  assert.ok(proof.includes("-- Input SHA-256 " + evidence.revision));
  return proof;
}

// Give the checker a TypeScript claim for the opposite of what the projected inputs justify.
// A syntax error, missing compiler or arbitrary non-zero exit cannot satisfy this test.
function rejectFalsePass(good, bad) {
  const positive = check(good, "pass");
  const negative = check(bad, "fail");
  const theorem = "theorem verdict : ";
  assert.ok(positive.includes(theorem) && negative.includes(theorem + "¬"));
  const forged =
    negative.slice(0, negative.indexOf(theorem)) + positive.slice(positive.indexOf(theorem));
  const result = spawnSync("lean", ["-DwarningAsError=true", "--stdin"], {
    input: forged,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Tactic `decide` proved that the proposition[\s\S]*is false/);
}

const form = {
  id: "form",
  component: "Form",
  version: "1",
  parts: [
    { part: "Shell" },
    { part: "Save", owner: "Shell", slot: "bar.actions", when: { ready: true } },
  ],
};
const source = "const Form = () => <Shell bar={{actions: ready && <Save/>}}/>";
const placed = (text) => proveJsxComposition(text, "form.tsx", form);
rejectFalsePass(placed(source), placed(source.replace("actions:", "footer:")));
assert.throws(() => proveJsxComposition(source, "form.tsx", { ...form, maxCases: 1 }), /cases/);
assert.throws(() => placed(source.replace("actions:", '"actions.main":')), /literal dot/);

// Both variants of the form can pass separately even if the condition
// distinguishing a ready action disappears from the shared requirements.
const states = [
  { id: "loading", meaning: "wait", facts: { ready: false } },
  { id: "ready", meaning: "edit", facts: { ready: true } },
  { id: "wide", meaning: "edit", facts: { ready: true } },
];
const views = (contract) => proveCompositionStates("form", contract, states);
const collapsed = views({ ...form, parts: [{ part: "Shell" }] });
assert.equal(collapsed.evidence.input.finding.coverage.collisions, 2);
rejectFalsePass(views(form), collapsed);

const row = `import { memo } from "react";
  type Props = { label: string, busy: boolean };
  const Row = memo(({label,busy}: Props) => <button disabled={busy}>{label}</button>,
    (a,b) => a.label === b.label && a.busy === b.busy);`;
const memo = (text) => proveMemo(text, "button.tsx");
const unsafe = memo(row.replace("a.label === b.label && ", ""));
assert.deepEqual(unsafe.evidence.input.finding.witness.changed, ["label"]);
rejectFalsePass(memo(row), unsafe);

function saved(name) {
  return {
    proof: readFileSync(`proofs/${name}.lean`, "utf8"),
    evidence: JSON.parse(readFileSync(`proofs/${name}.json`, "utf8")),
  };
}
check(saved("cart"), "pass");
rejectFalsePass(saved("repaired"), saved("original"));
console.log(
  "Lean rejected false passes for indistinguishable states, a moved slot, an ignored prop and a stale reset.",
);
