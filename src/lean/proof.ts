import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { engineVersion } from "../policy/resolve.ts";

const directory = new URL("../../proofs/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, directory), "utf8");
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function indexOf(names: readonly string[], name: string) {
  const index = names.indexOf(name);
  if (index < 0) throw new Error("Unknown proof symbol.");
  return index;
}

export function fin(index: number) {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error("Invalid finite index.");
  return `⟨${index}, by decide⟩`;
}

export function valuation(indices: number[]) {
  return `(fun i => [${indices.join(", ")}].contains i.val)`;
}

function lean(args: string[], input?: string) {
  const result = spawnSync("lean", args, {
    input,
    cwd: directory,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.error)
    throw new Error("Cannot run Lean. " + result.error.message, { cause: result.error });
  if (result.status !== 0)
    throw new Error(
      "Lean rejected the proof. " + (result.stdout || result.stderr || result.signal),
    );
  return result.stdout.trim();
}

function check(proof: string) {
  const version = read("lean-toolchain").trim().split(":v")[1];
  const installed = lean(["--short-version"]);
  if (installed !== version) throw new Error(`Expected Lean ${version}, found ${installed}.`);
  const report = lean(["-DwarningAsError=true", "--stdin"], proof);
  const axioms =
    report === "'verdict' does not depend on any axioms"
      ? []
      : /^'verdict' depends on axioms: \[([^\]\n]+)\]$/.exec(report)?.[1]?.split(", ");
  const allowed = new Set(["propext", "Classical.choice", "Quot.sound"]);
  if (!axioms || !axioms.every((axiom) => allowed.has(axiom)))
    throw new Error("Unexpected Lean axiom report: " + report);
  return { version: installed, axioms };
}

// Only trusted templates, fixed constructors, Booleans and indices go into
// Lean. All names, subject paths and user-supplied text stay in the evidence.
export function certify<T extends object>(
  model: T,
  lines: string[],
  extra?: "Comparison.lean" | "Diagnosis.lean" | "Details.lean",
) {
  const input = { schemaVersion: 1, engineVersion, ...model };
  const revision = sha256(JSON.stringify(input));
  const proof = [
    read("Verifier.lean"),
    ...(extra ? [read(extra)] : []),
    "-- Input SHA-256 " + revision,
    ...lines,
    "#print axioms verdict",
    "",
  ].join("\n");
  return {
    proof,
    evidence: { input, revision, proofSha256: sha256(proof), ...check(proof) },
  };
}
