import { isRecord } from "../json.ts";
import type { JsxComposition } from "../composition/jsx.ts";
import {
  type Composition,
  type CompositionState,
  verifyComposition,
  verifyCompositionStates,
} from "../composition/placement.ts";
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

function requirements(contract: Composition) {
  return contract.parts.map(({ part, owner, slot, when }) => ({
    part,
    owner,
    slot: (slot ?? "children").split("."),
    when: when ?? {},
  }));
}

/** Certify disjointness for the declared states. Selectors, reachability
 * and which meaning each state should have remain the caller's responsibility. */
export function proveCompositionStates(
  subject: string,
  contract: Composition,
  states: readonly CompositionState[],
) {
  const finding = verifyCompositionStates(subject, contract, states);
  if (finding.outcome !== "pass" && finding.outcome !== "fail")
    throw new Error(finding.reason ?? finding.summary);

  const expected = requirements(contract);
  const { predicates, symbols, clauses } = encode(expected, []);
  const meanings = [...new Set(states.map((s) => s.meaning))];
  const ids = states.map((s) => s.id);
  const scenarios = states.map(({ meaning, facts }, i) => {
    const indices = predicates.flatMap((k, j) => (facts[k] ? [j] : []));
    return `def view${i} : Scenario := ⟨${indexOf(meanings, meaning)}, active expected ${valuation(indices)}⟩`;
  });
  let claim = `Separated views :=\n  separation_sound (List.range ${symbols.length}) views`;
  if (finding.outcome === "fail") {
    const { first, second } = finding.witness ?? {};
    if (typeof first !== "string" || typeof second !== "string")
      throw new Error("Expected two indistinguishable states.");
    claim = `¬ Separated views :=\n  collision views view${indexOf(ids, first)} view${indexOf(ids, second)}`;
  }
  return certify({ subject, contract, states, predicates, symbols, meanings, finding }, [
    "open Composition",
    "set_option maxHeartbeats 12000000",
    "def expected : " + clauses(expected),
    ...scenarios,
    `def views : List Scenario := [${states.map((_, i) => "view" + i).join(", ")}]`,
    "theorem verdict : " + claim + " (by decide +kernel)",
  ]);
}

/** Kernel-check the finite projection of an explicit JSX contract.
 * Parsing, reachability and the behavior of child components remain assumptions. */
export function proveJsxComposition(text: string, subject: string, contract: JsxComposition) {
  const { parts, occurrences } = project(text, contract.component, contract);
  const finding = verifyComposition(subject, contract, occurrences, contract.maxCases);
  if (finding.outcome !== "pass" && finding.outcome !== "fail")
    throw new Error(finding.reason ?? finding.summary);

  const expected = requirements(contract);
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
