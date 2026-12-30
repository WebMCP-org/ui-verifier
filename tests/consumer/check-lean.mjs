import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { proveCompositionStates, proveJsxComposition } from "@mcp-b/ui-verifier/lean/composition";
import { proveAssignments } from "@mcp-b/ui-verifier/lean/assignments";
import { proveComparison } from "@mcp-b/ui-verifier/lean/comparison";
import { proveDiagnosis } from "@mcp-b/ui-verifier/lean/diagnosis";
import { proveDetailGate } from "@mcp-b/ui-verifier/lean/details";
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

const secret = "untrusted-name\\n#eval 5";
const visits = [
  { request: secret, record: "one", payload: "ignored" },
  { request: "second", record: "one" },
];
let calls = 0;
const current = proveDetailGate(secret, visits, (a, b) => {
  ++calls;
  assert.notEqual(a, b);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(b));
  assert.deepEqual(Object.keys(a).sort(), ["record", "request"]);
  return a.request === b.request;
});
assert.equal(calls, 4);
assert.ok(!current.proof.includes("untrusted-name"));
assert.ok(!JSON.stringify(current.evidence).includes("ignored"));
const rejectedCurrent = proveDetailGate(secret, visits, () => false);
assert.match(rejectedCurrent.evidence.input.finding.summary, /current reply was rejected/);
rejectFalsePass(current, rejectedCurrent);

const compare = proveComparison(secret, {
  signals: [secret, "text"],
  observations: ["a", "b"].map((id) => ({
    id,
    samples: [
      [id, "x"],
      [id, "x"],
    ],
  })),
});
assert.deepEqual(compare.evidence.input.finding.minimal, [[0]]);
assert.ok(!compare.proof.includes("untrusted-name"));
const forged = compare.proof.replace(
  /def alternatives : .*$/mu,
  "def alternatives : List (List (Fin 2)) := [[1]]",
);
const rejected = spawnSync("lean", ["-DwarningAsError=true", "--stdin"], {
  input: forged,
  encoding: "utf8",
  timeout: 60000,
});
assert.equal(rejected.status, 1);
assert.match(rejected.stdout, /Tactic `decide` proved that the proposition[\s\S]*is false/);
const controls = ["ok", "bad", "other"].map((id) => ({
  id,
  witness: id,
  failures: id === "ok" ? [] : [{ id: secret, code: "missing" }],
}));
const checks = [{ id: secret, coverage: 1 }];
const diagnosis = {
  engine: "webkit",
  name: secret,
  book: "shop",
  storyId: "story",
  plan: { checks, controls },
  evidence: controls.map(({ id, witness, failures }) => ({
    id,
    witness,
    checks: [
      {
        ...checks[0],
        ...(failures.length ? { outcome: "fail", code: "missing" } : { outcome: "pass" }),
      },
    ],
  })),
};
const diagnosed = proveDiagnosis(secret, [diagnosis]);
assert.ok(!diagnosed.proof.includes("untrusted-name"));
assert.deepEqual(diagnosed.evidence.input.finding.collision, [1, 2]);
diagnosis.evidence[2].checks = diagnosis.evidence[0].checks;
const missed = proveDiagnosis(secret, [diagnosis]);
assert.equal(missed.evidence.input.finding.classifies, false);
assert.equal(missed.evidence.input.finding.misclassified, 2);

const slots = [
  { id: "save", expected: "current" },
  { id: "undo", expected: "previous" },
];
const choices = ["current", "previous"];
const trials = slots.flatMap(({ id, expected }) =>
  choices.map((choice) => ({
    slot: id,
    choice,
    outcome: choice === expected ? "pass" : "fail",
  })),
);
const prove = (rows) => proveAssignments("toolbar", { slots, choices }, rows);
const escaped = structuredClone(trials);
escaped[1].outcome = "pass";
rejectFalsePass(prove(trials.toReversed()), prove(escaped));
assert.throws(() => prove(trials.slice(1)), /complete/);
assert.throws(() => prove([trials[0], ...trials.slice(0, -1)]), /repeated/);
assert.throws(
  () => prove([{ ...trials[0], outcome: "unknown" }, ...trials.slice(1)]),
  /inconclusive/,
);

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
check(saved("summary"), "pass");
rejectFalsePass(saved("repaired"), saved("original"));
console.log(
  "Lean rejected false passes for indistinguishable states, a moved slot, an ignored prop and a stale reset.",
);
