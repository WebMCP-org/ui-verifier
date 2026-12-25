import type { Exception, Policy, Severity } from "./resolve.ts";

export type Outcome = "pass" | "fail" | "unknown" | "error" | "not_applicable";
export type Method = "source" | "formula" | "model" | "bounded" | "browser" | "measurement";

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

export function sameRun(current: Identity, reply: Identity) {
  return (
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
    const required =
      kind === "subject" && setting.targets?.some((t) => t === "*" || t === identity.storyId);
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
      const exception = policy.exceptions.find(
        (e) => e.ruleId === id && e.scope === identity.storyId,
      );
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
        ...(exception && { exception }),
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

export function diagnostic(finding: Finding) {
  const { subject, source, ruleId, outcome, summary, reason, expected, observed } = finding;
  return [
    `${subject}${source ? ":" + source.line + ":" + source.column : ""} [${ruleId}] ${outcome} — ${summary}`,
    reason,
    expected && "Expected " + expected,
    observed && "Observed " + observed,
    finding.steps?.join(" → "),
  ]
    .filter(Boolean)
    .join(" · ");
}
