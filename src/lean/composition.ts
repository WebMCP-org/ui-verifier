import { isRecord } from "../json.ts";
import type { JsxComposition } from "../composition/jsx.ts";
import { verifyComposition } from "../composition/placement.ts";
import { project } from "../composition/projection.ts";
import { certify, fin, indexOf, sha256, valuation } from "./proof.ts";

interface Clause {
  part: string;
  owner?: string;
  slot: readonly string[];
  when: Readonly<Record<string, boolean>>;
}

function encode(expected: Clause[], observed: Clause[]) {
  const all = [...expected, ...observed];
  const symbols = [
    ...new Set(all.flatMap((p) => [p.part, ...(p.owner ? [p.owner] : []), ...p.slot])),
  ].sort();
  const predicates = [...new Set(all.flatMap((p) => Object.keys(p.when)))].sort();
  const symbol = (name: string) => indexOf(symbols, name);
  function clause({ part, owner, slot, when }: Clause) {
    const parent = owner === undefined ? "none" : "some " + symbol(owner);
    const path = slot.map(symbol).join(", ");
    const guards = Object.entries(when).map(
      ([key, value]) => `(${fin(indexOf(predicates, key))}, ${value ? "true" : "false"})`,
    );
    return `⟨⟨${symbol(part)}, ${parent}, [${path}]⟩, [${guards.join(", ")}]⟩`;
  }
  function clauses(items: Clause[]) {
    return `List (Clause ${predicates.length}) := [\n  ${items.map(clause).join(",\n  ")}\n]`;
  }
  return { predicates, symbols, symbol, clauses };
}

/** Kernel-check the finite projection of an explicit JSX contract.
 * Parsing, reachability and the behavior of child components remain assumptions. */
export function proveJsxComposition(text: string, subject: string, contract: JsxComposition) {
  const { parts, occurrences } = project(text, contract.component, contract);
  const finding = verifyComposition(subject, contract, occurrences, contract.maxCases);
  if (finding.outcome !== "pass" && finding.outcome !== "fail")
    throw new Error(finding.reason ?? finding.summary);

  const expected = contract.parts.map(({ part, owner, slot, when }) => ({
    part,
    owner,
    slot: (slot ?? "children").split("."),
    when: when ?? {},
  }));
  const observed = parts.map((p) => ({ ...p, slot: p.slot ?? ["children"] }));
  const { predicates, symbols, symbol, clauses } = encode(expected, observed);
  if (finding.coverage?.checked !== 2 ** predicates.length)
    throw new Error("Incomplete TypeScript coverage.");

  let statement = "Conforms expected observed :=\n  sound expected observed";
  if (finding.outcome === "fail") {
    const { facts, part } = finding.witness ?? {};
    if (
      !isRecord(facts) ||
      typeof part !== "string" ||
      predicates.some((k) => typeof facts[k] !== "boolean")
    )
      throw new Error("Expected a concrete composition witness.");
    const indices = predicates.flatMap((k, i) => (facts[k] ? [i] : []));
    statement = `¬ Conforms expected observed :=\n  refute expected observed ${valuation(indices)} ${symbol(part)}`;
  }

  const input = {
    subject,
    sourceSha256: sha256(text),
    contract,
    expected,
    observed,
    predicates,
    symbols,
    finding,
  };
  return certify(input, [
    "open Composition",
    "def expected : " + clauses(expected),
    "def observed : " + clauses(observed),
    "theorem verdict : " + statement + " (by decide +kernel)",
  ]);
}
