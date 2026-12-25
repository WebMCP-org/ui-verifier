import type { Finding } from "../policy/report.ts";
import { axeContexts } from "./axe-context.ts";
import { locationOf } from "./tree.ts";

export async function checkAxe(doc: Document): Promise<Finding[]> {
  const { default: axe } = await import("axe-core");
  const base = {
    ruleId: "axe",
    method: "browser",
    subject: "document",
    scope: `axe-core ${axe.version}`,
    assumptions: ["One rendered state. Automatic rules cannot establish full accessibility."],
  } as const;
  const axeRules = [
    ...new Set([
      ...axe
        .getRules(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .map((rule) => rule.ruleId),
      "landmark-unique",
      "aria-dialog-name",
      "tabindex",
      "label-content-name-mismatch",
    ]),
  ];
  const result = await axe.run(doc.body, {
    runOnly: { type: "rule", values: axeRules },
    elementRef: true,
    resultTypes: ["violations", "incomplete"],
  });
  const findings: Finding[] = [];
  for (const violation of result.violations) {
    const elements = violation.nodes.map((node) =>
      node.element ? locationOf(node.element) : "unavailable",
    );
    findings.push({
      ...base,
      subject: elements[0] ?? base.subject,
      outcome: "fail",
      summary: violation.help,
      witness: {
        rule: violation.id,
        help: violation.helpUrl,
        elements,
        experimental: violation.tags.includes("experimental"),
        contexts: axeContexts(violation.id, violation.nodes),
      },
      coverage: { affected: elements.length, selected: axeRules.length },
    });
  }
  for (const rule of result.incomplete) {
    // A rule ID with no location leaves reviewers searching an entire screen.
    // Keep only structural paths. Axe messages may contain rendered text.
    const elements = rule.nodes
      .slice(0, 3)
      .map((node) => (node.element ? locationOf(node.element) : "unavailable"));
    findings.push({
      ...base,
      outcome: "unknown",
      subject: elements[0] ?? base.subject,
      summary: rule.help,
      coverage: {
        selected: axeRules.length,
        incomplete: rule.nodes.length,
        shown: elements.length,
      },
      reason:
        "Axe could not determine the outcome for " +
        rule.id +
        ". Review the listed elements in this story.",
      witness: {
        rule: rule.id,
        help: rule.helpUrl,
        elements,
        experimental: rule.tags.includes("experimental"),
        contexts: axeContexts(rule.id, rule.nodes),
      },
    });
  }
  if (!findings.length)
    findings.push({
      ...base,
      outcome: result.passes.length ? "pass" : "not_applicable",
      summary: "No violations from the selected axe rules.",
      coverage: {
        selected: axeRules.length,
        applicable: result.passes.length,
        inapplicable: result.inapplicable.length,
      },
    });
  return findings;
}
