import type { Finding } from "../policy/report.ts";

/** One named occurrence. An omitted owner is the root, an omitted slot is children. */
export interface Placement {
  part: string;
  owner?: string;
  slot?: string;
  /** A conjunction of named boolean facts. The empty conjunction is true. */
  when?: Readonly<Record<string, boolean>>;
}

export interface Composition {
  id: string;
  version: string;
  parts: readonly Placement[];
}

/** Only for projections that collect *every* direct child of the listed owners.
 * Browser selectors enumerate named parts and cannot promise this. */
export interface SourceComposition extends Composition {
  closedChildren?: readonly string[];
}

export interface LocatedPart extends Placement {
  source?: Finding["source"];
}

const active = (part: Placement, facts: Record<string, boolean>) =>
  Object.entries(part.when ?? {}).every(([key, value]) => facts[key] === value);

function validate(contract: Composition) {
  const text = (s: unknown) => typeof s === "string" && s.trim().length > 0;
  if (
    !text(contract?.id) ||
    !text(contract.version) ||
    !Array.isArray(contract.parts) ||
    !contract.parts.length
  )
    throw new Error("Supply a versioned composition with at least one part.");
  for (const item of contract.parts) {
    if (
      !text(item?.part) ||
      (item.owner !== undefined && !text(item.owner)) ||
      (item.slot !== undefined && (!item.owner || !text(item.slot))) ||
      (item.when !== undefined &&
        (typeof item.when !== "object" ||
          !item.when ||
          Array.isArray(item.when) ||
          !Object.entries(item.when).every(([k, v]) => text(k) && typeof v === "boolean"))) ||
      Object.keys(item).some((key) => !["owner", "part", "slot", "when"].includes(key))
    )
      throw new Error(
        "Each part needs a name, an optional owner and slot, and boolean conditions.",
      );
  }
}

// A named owner denotes a single instance. Otherwise two different parents
// could each satisfy half a contract and appear to form a single valid tree.
function validateOwnership(parts: readonly Placement[]) {
  const owners = new Map(parts.map(({ part, owner }) => [part, owner]));
  if (!owners.size) return;
  if (owners.size !== parts.length)
    throw new Error("A composition declares the same part twice in one case.");
  for (const { part } of parts) {
    const path = new Set<string>();
    for (let name: string | undefined = part; name; name = owners.get(name)) {
      if (path.has(name)) throw new Error("Cyclic ownership at " + name + ".");
      if (!owners.has(name)) throw new Error("Missing owner " + name + " for " + part + ".");
      path.add(name);
    }
  }
}

const address = ({ owner, slot }: Placement) =>
  owner ? owner + "." + (slot ?? "children") : "root";

function difference(
  expected: readonly Placement[],
  observed: readonly LocatedPart[],
  names: Set<string>,
) {
  for (const name of names) {
    const target = expected.find(({ part }) => part === name);
    const found = observed.filter(({ part }) => part === name);
    const [first, duplicate] = found;
    if (!target && !first) continue;
    if (
      target &&
      first &&
      !duplicate &&
      target.owner === first.owner &&
      (target.slot ?? "children") === (first.slot ?? "children")
    )
      continue;
    return {
      part: name,
      expected: target ? [address(target)] : [],
      observed: found.map(address),
      source: (duplicate ?? first)?.source,
    };
  }
}

const scope = "unique named parts and their immediate owners and slots";
export const compositionRule = "composition";

/** Compare a single observed state. Adapters must supply the complete set of
 * occurrences of each declared name, including duplicates and stray roots. */
export function checkComposition(
  subject: string,
  contract: Composition,
  observed: readonly LocatedPart[],
  facts: Record<string, boolean> = {},
): Finding {
  const base = { ruleId: compositionRule, subject, scope, method: "browser" as const };
  try {
    validate(contract);
    for (const part of contract.parts) {
      for (const name of Object.keys(part.when ?? {}))
        if (!Object.hasOwn(facts, name) || typeof facts[name] !== "boolean")
          return {
            ...base,
            outcome: "unknown",
            summary: "Incomplete composition state.",
            reason: "Supply the condition " + name + ".",
          };
    }
    const selected = contract.parts.filter((part) => active(part, facts));
    validateOwnership(selected);
    const diff = difference(selected, observed, new Set(contract.parts.map(({ part }) => part)));
    return {
      ...base,
      contract: { id: contract.id, version: contract.version },
      coverage: { states: 1, requiredParts: selected.length },
      ...(diff
        ? violation(diff, facts)
        : { outcome: "pass", summary: "The observed parts occupy their declared slots." }),
    };
  } catch (error) {
    return {
      ...base,
      outcome: "error",
      summary: "Invalid composition.",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function violation(
  diff: NonNullable<ReturnType<typeof difference>>,
  facts: Record<string, boolean>,
) {
  const { part, expected, observed, source } = diff;
  return {
    outcome: "fail" as const,
    summary: part + " has the wrong count or owner.",
    expected: expected.join(", ") || "absent",
    observed: observed.join(", ") || "absent",
    witness: { facts, part, expected, observed },
    ...(source && { source }),
  };
}

/** Exhaust the finite projection. No sampling, and no inferring that an
 * assignment of independent predicates is reachable in an application. */
export function verifyComposition(
  subject: string,
  contract: SourceComposition,
  model: readonly LocatedPart[],
  maxCases = 256,
): Finding {
  const base = {
    ruleId: compositionRule,
    subject,
    scope,
    method: "formula" as const,
    assumptions: ["Named predicates are independent and stable within one evaluation."],
  };
  try {
    validate(contract);
    if (!Number.isSafeInteger(maxCases) || maxCases < 1 || maxCases > 4096)
      throw new Error("Set maxCases to an integer from 1 to 4096.");
    const names = new Set(contract.parts.map(({ part }) => part));
    const closed = contract.closedChildren ?? [];
    if (!Array.isArray(closed) || closed.some((name) => !names.has(name)))
      throw new Error("Close children only on declared owners.");
    const projected = model.filter(
      ({ part, owner, slot }) =>
        names.has(part) || (owner && closed.includes(owner) && (slot ?? "children") === "children"),
    );
    const compared = new Set([...names, ...projected.map(({ part }) => part)]);
    const keys = [
      ...new Set([...contract.parts, ...projected].flatMap((part) => Object.keys(part.when ?? {}))),
    ].sort();
    const total = 2 ** keys.length;
    const identity = { ...base, contract: { id: contract.id, version: contract.version } };
    if (total > maxCases)
      return {
        ...identity,
        outcome: "unknown",
        summary: "Composition case budget exceeded.",
        reason: `${keys.length} predicates need 2^${keys.length} cases. Split the contract or adjust maxCases (currently ${maxCases}).`,
        coverage: { predicates: keys.length, checked: 0, maxCases },
      };
    let witness: ReturnType<typeof violation> | undefined;
    let fewest = Infinity;
    let failures = 0;
    for (let mask = 0; mask < total; mask++) {
      const facts = Object.fromEntries(keys.map((key, i) => [key, Boolean(mask & (1 << i))]));
      const selected = contract.parts.filter((part) => active(part, facts));
      validateOwnership(selected);
      const diff = difference(
        selected,
        projected.filter((part) => active(part, facts)),
        compared,
      );
      if (!diff) continue;
      failures++;
      const size = Object.values(facts).filter(Boolean).length;
      if (size < fewest) {
        witness = violation(diff, facts);
        fewest = size;
      }
    }
    return {
      ...identity,
      coverage: { predicates: keys.length, checked: total, failed: failures, parts: names.size },
      ...(witness ?? {
        outcome: "pass",
        summary:
          total === 1
            ? "The declared parts match without any conditions."
            : `The declared parts match in all ${total} predicate assignments.`,
      }),
    };
  } catch (error) {
    return {
      ...base,
      outcome: "error",
      summary: "Invalid composition.",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
