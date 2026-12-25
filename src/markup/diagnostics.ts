import type { Finding } from "../policy/report.ts";

export const dynamic = /\{\{|\$\{|<%|<\?|\[\[|\{%/;

export function nearest(name: string, choices: string[]) {
  if (name.length > 150) return;
  let distance = Math.min(4, Math.ceil(name.length / 3));
  let correction: string | undefined;
  for (const value of choices) {
    if (Math.abs(name.length - value.length) > distance) continue;
    let row = Array.from({ length: value.length + 1 }, (_, n) => n);
    for (let i = 1; i <= name.length; i++) {
      const next = [i];
      for (let j = 1; j <= value.length; j++)
        next.push(
          Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(value[j - 1] !== name[i - 1])),
        );
      row = next;
    }
    const cost = row[value.length];
    if (cost <= distance) {
      correction = value;
      distance = cost - 1;
    }
  }
  return correction;
}

/** Collect findings in source order. Preserve positions without copying the page into a report. */
export function createDiagnostics(html: string, subject: string) {
  const findings: Finding[] = [];
  const rules = {
    HTML01: {
      ruleId: "HTML01",
      scope: "static custom-element use",
      subject,
      method: "source",
      assumptions: [
        "Supplied manifests describe the approved element families. Global, ARIA and data attributes are allowed. Boolean inputs follow presence semantics. Only closed string unions are exhaustive.",
      ],
    },
    "css-comment": {
      ruleId: "css-comment",
      method: "source",
      scope: "literal CSS declaration blocks",
      subject,
    },
    CS01: {
      ruleId: "CS01",
      scope: "literal CSS variable references",
      subject,
      method: "source",
      assumptions: [
        "Published names, local declarations and documented host properties. A declaration does not establish resolution in every theme.",
      ],
    },
  } as const;
  function position(offset: number) {
    const prefix = html.slice(0, offset);
    return { line: prefix.split("\n").length, column: offset - prefix.lastIndexOf("\n") };
  }
  function unknown(ruleId: keyof typeof rules, reason: string, offset = 0) {
    if (findings.some((f) => f.reason === reason && f.ruleId === ruleId)) return;
    findings.push({
      ...rules[ruleId],
      outcome: "unknown",
      reason,
      summary: "Static coverage is incomplete.",
      source: position(offset),
    });
  }
  function problem(
    kind: "tag" | "attribute" | "slot" | "token",
    name: string,
    allowed: string[],
    offset: number,
    host?: string,
  ) {
    const rule = kind === "token" ? rules.CS01 : rules.HTML01;
    const correction = nearest(name, allowed);
    const noun = host ? " on " + host : "";
    findings.push({
      ...rule,
      outcome: "fail",
      summary:
        "Unknown " +
        kind +
        " " +
        name +
        noun +
        ". " +
        (correction ? "Try " + correction + "." : "Choose a declared " + kind + "."),
      source: position(offset),
      witness: { kind, name, host, correction },
      observed: name,
      expected: correction ?? "A declared " + kind,
    });
  }

  function misuse(
    kind: "choice" | "property" | "boolean" | "conflict" | "child",
    host: string,
    name: string,
    offset: number,
    summary: string,
    correction: string,
    allowed?: string[],
  ) {
    findings.push({
      ...rules.HTML01,
      outcome: "fail",
      summary,
      expected: correction,
      source: position(offset),
      // Keep literal input data out of diagnostics. Repairs use public names.
      witness: { kind, name, host, correction, ...(allowed && { allowed }) },
    });
  }

  return { rules, findings, position, unknown, problem, misuse };
}

export type Diagnostics = ReturnType<typeof createDiagnostics>;
