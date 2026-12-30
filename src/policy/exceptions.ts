import { isRecord } from "../json.ts";
import type { Exception, Policy } from "./resolve.ts";

const axeId = /^axe\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

/** A scoped axe exception names the check that produced the finding. Older
 * releases reject this ID instead of silently granting a story-wide waiver. */
export function knownExceptionRule(rules: object, id: unknown) {
  if (typeof id !== "string") return false;
  if (!id.startsWith("axe/")) return Object.hasOwn(rules, id);
  return axeId.test(id) && Object.hasOwn(rules, "axe") && !Object.hasOwn(rules, id);
}

/** The same finding must have one unambiguous owner, reason and expiry.
 * Validate once per policy, regardless of preset order. */
export function conflictingException(exceptions: Exception[]) {
  const byStory = new Map<string, Set<string>>();
  for (const entry of exceptions) {
    const { scope, ruleId } = entry;
    const ids = byStory.get(scope) ?? new Set<string>();
    if (
      ids.has(ruleId) ||
      (ruleId === "axe" && [...ids].some((id) => id.startsWith("axe/"))) ||
      (ruleId.startsWith("axe/") && ids.has("axe"))
    )
      return entry;
    ids.add(ruleId);
    byStory.set(scope, ids);
  }
}

export function checkId(ruleId: string, witness: unknown) {
  if (ruleId === "axe" && isRecord(witness) && typeof witness.rule === "string") {
    const id = "axe/" + witness.rule;
    if (axeId.test(id)) return id;
  }
  return ruleId;
}

export function exceptionFor(policy: Policy, story: string, ruleId: string, witness: unknown) {
  const check = checkId(ruleId, witness);
  return policy.exceptions.find(
    (e) => e.scope === story && (e.ruleId === ruleId || e.ruleId === check),
  );
}
