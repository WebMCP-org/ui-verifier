import { checkId, exceptionFor } from "./exceptions.ts";
import { isRecord } from "../json.ts";
import type { EffectiveRule, Exception, Policy, Severity } from "./resolve.ts";
import { isEvidence, isPolicy, type outcomes, type methods } from "./shape.ts";

export type Outcome = (typeof outcomes)[number];
export type Method = (typeof methods)[number];

export interface Finding {
  ruleId: string;
  contract?: { id: string; version: string };
  outcome: Outcome;
  method: Method;
  subject: string;
  scope: string;
  summary: string;
  reason?: string;
  assumptions?: readonly string[];
  expected?: string;
  observed?: string;
  steps?: readonly string[];
  coverage?: Record<string, number>;
  witness?: Record<string, unknown>;
  source?: { line: number; column: number };
}

export interface Identity {
  storyId: string;
  inputRevision: string;
  runId: string;
}

export interface Verdict extends Finding {
  ruleVersion: string;
  severity: Severity;
  exception?: Exception;
}

export interface Report extends Identity {
  schemaVersion: 1;
  policy: Policy;
  policyRevision: string;
  environment: Record<string, string | number>;
  findings: Verdict[];
  exitCode: number;
}

export function sameRun(current: Identity, reply: unknown): reply is Identity {
  return (
    isRecord(reply) &&
    current.storyId === reply.storyId &&
    current.inputRevision === reply.inputRevision &&
    current.runId === reply.runId
  );
}

/** A crash always stops CI. Waivers affect the decision, never the observation. */
export function exitCode(findings: readonly Pick<Verdict, "outcome" | "severity" | "exception">[]) {
  if (findings.some((f) => f.outcome === "error")) return 3;
  const required = findings.filter((f) => f.severity === "error" && !f.exception);
  if (required.some((f) => f.outcome === "fail")) return 1;
  if (required.some((f) => f.outcome === "unknown")) return 2;
  return 0;
}

function requiredFor(rule: EffectiveRule, storyId: string) {
  return rule.targets?.some((target) => target === "*" || target === storyId);
}

/** Validate a JSON report before using it for CI or display. An index
 * describes the inventory. Only a subject owes per-story observations. */
export function isReport(value: unknown, kind: "subject" | "index" = "subject"): value is Report {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    !isPolicy(value.policy) ||
    typeof value.storyId !== "string" ||
    !value.storyId ||
    typeof value.inputRevision !== "string" ||
    !value.inputRevision ||
    typeof value.policyRevision !== "string" ||
    !value.policyRevision ||
    typeof value.runId !== "string" ||
    !value.runId ||
    !isRecord(value.environment) ||
    !Object.values(value.environment).every((v) => typeof v === "string" || Number.isFinite(v)) ||
    !isEvidence(value.findings, value.policy, value.storyId) ||
    exitCode(value.findings) !== value.exitCode
  )
    return false;
  const { findings, policy, storyId } = value;
  if (kind === "index") return storyId === "index" && findings.every((f) => f.ruleId === "CV01");
  const observed = new Set(findings.map((finding) => finding.ruleId));
  return Object.entries(policy.rules).every(
    ([id, rule]) => !requiredFor(rule, storyId) || observed.has(id),
  );
}

/** JSON round-trips restore Object.prototype. Only a configured rule can
 * justify a verdict, including when a rule ID is also a built-in property. */
export function ruleDefinition(policy: Policy, id: string) {
  const entry = policy.rules[id];
  if (!Object.hasOwn(policy.rules, id) || !entry?.definition)
    throw new Error(`Undefined rule ${id}.`);
  return entry.definition;
}

export function report(
  identity: Identity,
  policy: Policy,
  policyRevision: string,
  evidence: Finding[],
  environment: Report["environment"],
  {
    today = new Date().toISOString().slice(0, 10),
    kind = "subject",
  }: { today?: string; kind?: "subject" | "index" } = {},
): Report {
  // A static Storybook may outlive its exception. Check again in the preview and CLI.
  for (const exception of policy.exceptions) {
    if (today >= exception.expires) throw new Error(`Expired exception for ${exception.ruleId}.`);
  }
  const findings: Verdict[] = [];
  for (const [id, setting] of Object.entries(policy.rules)) {
    const selected = evidence.filter((f) => f.ruleId === id);
    const required = kind === "subject" && requiredFor(setting, identity.storyId);
    if (required && !selected.length) {
      selected.push({
        ruleId: id,
        outcome: "unknown",
        method: "source",
        subject: identity.storyId,
        scope: "coverage",
        summary: "Required evidence is missing.",
        reason: `Configure ${setting.definition.adapter} for this target.`,
      });
    }
    for (const finding of selected) {
      const { severity, definition } = setting;
      const result: Finding =
        severity === "off"
          ? {
              ruleId: id,
              method: finding.method,
              scope: finding.scope,
              subject: finding.subject,
              outcome: "not_applicable",
              summary: "Excluded by policy.",
            }
          : finding;
      findings.push({
        ...result,
        severity,
        ruleVersion: definition.version,
        exception: exceptionFor(policy, identity.storyId, id, result.witness),
      });
    }
  }
  for (const item of evidence) ruleDefinition(policy, item.ruleId);
  return {
    schemaVersion: 1,
    ...identity,
    policy,
    policyRevision,
    environment,
    findings,
    exitCode: exitCode(findings),
  };
}

export function diagnostic(finding: Finding | Verdict) {
  const { subject, source, ruleId, outcome, summary, reason, expected, observed } = finding;
  const exception = "exception" in finding && finding.exception;
  return [
    `${subject}${source ? ":" + source.line + ":" + source.column : ""} [${checkId(ruleId, finding.witness)}] ${outcome} — ${summary}`,
    exception &&
      (outcome === "fail" || outcome === "unknown") &&
      `Covered by ${exception.ruleId} exception until ${exception.expires}`,
    reason,
    expected && "Expected " + expected,
    observed && "Observed " + observed,
    finding.steps?.join(" → "),
  ]
    .filter(Boolean)
    .join(" · ");
}
