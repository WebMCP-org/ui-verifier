import { isCount, isMember, isRecord, isStringList, records } from "../json.ts";
import type { EffectiveRule, Exception, Policy, Rule } from "./resolve.ts";
import { conflictingException, exceptionFor, knownExceptionRule, validDay } from "./exceptions.ts";
import type { Verdict } from "./report.ts";

/** The policy reader accepts exactly the groups the panel can display. */
export const categories = [
  "Behavior",
  "Rendering",
  "Design system",
  "Accessibility",
  "Speed",
  "Data contracts",
] as const;

export const outcomes = ["pass", "fail", "unknown", "error", "not_applicable"] as const;
export const methods = ["source", "formula", "model", "bounded", "browser", "measurement"] as const;

function named(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isRule(value: unknown): value is Rule {
  return (
    isRecord(value) &&
    named(value.id) &&
    !Object.hasOwn(Object.prototype, value.id) &&
    named(value.version) &&
    named(value.adapter) &&
    named(value.claim) &&
    named(value.remedy) &&
    isMember(["consumer", "component", "fixture"], value.owner) &&
    isMember(categories, value.category) &&
    (value.requires === undefined ||
      (isStringList(value.requires) && value.requires.every(named))) &&
    (value.budget === undefined || isMember(["min", "max"], value.budget))
  );
}

function isEffective(value: unknown, id: string): value is EffectiveRule {
  return (
    isRecord(value) &&
    isRule(value.definition) &&
    value.definition.id === id &&
    isMember(["off", "warn", "error"], value.severity) &&
    isRecord(value.origins) &&
    Object.values(value.origins).every(named) &&
    (value.locked === undefined || typeof value.locked === "boolean") &&
    (value.limit === undefined ||
      (Boolean(value.definition.budget) &&
        typeof value.limit === "number" &&
        Number.isFinite(value.limit) &&
        value.limit >= 0)) &&
    (value.targets === undefined ||
      (isStringList(value.targets) &&
        value.targets.length > 0 &&
        value.targets.every((target) => named(target) && target === target.trim())))
  );
}

function isException(value: unknown): value is Exception {
  return (
    isRecord(value) &&
    named(value.ruleId) &&
    (value.ruleId !== "axe" || !("axeRule" in value)) &&
    named(value.scope) &&
    value.scope !== "*" &&
    named(value.reason) &&
    named(value.owner) &&
    validDay(value.expires)
  );
}

export function isPolicy(value: unknown): value is Policy {
  if (
    !isRecord(value) ||
    !named(value.engineVersion) ||
    !isStringList(value.layers) ||
    !isRecord(value.rules) ||
    !records(value.exceptions)
  )
    return false;
  const { rules, exceptions, expiredExceptions } = value;
  return (
    Object.entries(rules).every(([id, setting]) => isEffective(setting, id)) &&
    (expiredExceptions === undefined ||
      (records(expiredExceptions) &&
        expiredExceptions.every(
          (e) =>
            knownExceptionRule(rules, e.ruleId) &&
            named(e.scope) &&
            e.scope !== "*" &&
            validDay(e.expires),
        ))) &&
    exceptions.every(isException) &&
    exceptions.every((e) => knownExceptionRule(rules, e.ruleId)) &&
    !conflictingException(exceptions)
  );
}

function matchesException(value: unknown, expected: Exception | undefined) {
  if (!expected) return value === undefined;
  return (
    isException(value) &&
    expected.ruleId === value.ruleId &&
    expected.scope === value.scope &&
    expected.owner === value.owner &&
    expected.expires === value.expires &&
    expected.reason === value.reason
  );
}

function isVerdict(item: Record<string, unknown>, policy: Policy, storyId: string) {
  const { ruleId, outcome, method, contract, source, coverage, witness } = item;
  if (!named(ruleId) || !Object.hasOwn(policy.rules, ruleId)) return false;
  const rule = policy.rules[ruleId];
  if (
    !rule ||
    rule.severity !== item.severity ||
    rule.definition.version !== item.ruleVersion ||
    (rule.severity === "off" && outcome !== "not_applicable")
  )
    return false;
  const exception = exceptionFor(policy, storyId, ruleId, witness);
  return (
    matchesException(item.exception, exception) &&
    isMember(outcomes, outcome) &&
    isMember(methods, method) &&
    typeof item.subject === "string" &&
    (item.screenStep === undefined || (item.screenStep === true && named(item.subject))) &&
    typeof item.scope === "string" &&
    typeof item.summary === "string" &&
    [item.reason, item.expected, item.observed].every(
      (s) => s === undefined || typeof s === "string",
    ) &&
    (item.assumptions === undefined || isStringList(item.assumptions)) &&
    (item.steps === undefined || isStringList(item.steps)) &&
    (contract === undefined ||
      (isRecord(contract) && named(contract.id) && named(contract.version))) &&
    (source === undefined ||
      (isRecord(source) && isCount(source.line) && isCount(source.column))) &&
    (witness === undefined || isRecord(witness)) &&
    (coverage === undefined ||
      (isRecord(coverage) && Object.values(coverage).every(Number.isFinite)))
  );
}

export function isEvidence(value: unknown, policy: Policy, storyId: string): value is Verdict[] {
  return (
    records(value) && value.length > 0 && value.every((item) => isVerdict(item, policy, storyId))
  );
}
