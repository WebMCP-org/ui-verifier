import type { Finding } from "../policy/report.ts";
import { hiddenAncestor, locationOf, type Tree } from "./tree.ts";

const references = [
  "aria-labelledby",
  "aria-describedby",
  "aria-controls",
  "aria-errormessage",
  "aria-activedescendant",
  "aria-owns",
  "aria-details",
  "list",
  "for",
];

const referencedNodes = references.map((attr) => "[" + attr + "]").join(",");

function referenceIds(node: Element, attr: string) {
  const value = node.getAttribute(attr)?.trim();
  if (!value) return [];
  const view = node.ownerDocument.defaultView;
  if (attr === "for") return view && node instanceof view.HTMLLabelElement ? [value] : [];
  if (attr === "list") return view && node instanceof view.HTMLInputElement ? [value] : [];
  return value.split(/\s+/);
}

function referenceIssue(node: Element, attr: string, matches: number) {
  if (matches !== 1) return "Expected one target in this tree.";
  const view = node.ownerDocument.defaultView;
  if (
    view &&
    ((attr === "for" && node instanceof view.HTMLLabelElement && !node.control) ||
      (attr === "list" && node instanceof view.HTMLInputElement && !node.list))
  )
    return "The target is ineligible for this association.";
}

function checkReferenceTree(tree: Tree) {
  let checked = 0;
  let deferred = 0;
  const issues: { element: string; attribute: string; matches: number; reason: string }[] = [];

  const counts = new Map<string, number>();
  for (const node of tree.querySelectorAll("[id]")) {
    if (node.id) counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
  }

  for (const node of tree.querySelectorAll(referencedNodes)) {
    for (const attr of references) {
      for (const id of referenceIds(node, attr)) {
        const matches = counts.get(id) ?? 0;
        if (
          !matches &&
          attr === "aria-controls" &&
          node.getAttribute("aria-expanded") === "false"
        ) {
          deferred++;
          continue;
        }
        checked++;
        const reason = referenceIssue(node, attr, matches);
        if (reason) issues.push({ element: locationOf(node), attribute: attr, matches, reason });
      }
    }
  }
  return { checked, deferred, issues };
}

export function inspectReferences(roots: Iterable<Tree>): Finding {
  let checked = 0;
  let deferred = 0;
  const issues = [];
  for (const tree of roots) {
    const result = checkReferenceTree(tree);
    checked += result.checked;
    deferred += result.deferred;
    issues.push(...result.issues);
  }
  const base = {
    ruleId: "AX01",
    method: "browser",
    subject: "document",
    scope: "local ID references",
    coverage: { checked, deferred, invalid: issues.length },
    assumptions: [
      "Document and open shadow roots. Closed popup controls are deferred until expanded.",
    ],
  } as const;
  const [first] = issues;
  if (first)
    return {
      ...base,
      outcome: "fail",
      summary: `${issues.length} invalid local reference(s).`,
      subject: first.element,
      witness: { issues },
      expected: "One eligible target per reference",
      observed: first.attribute + " · " + first.reason,
    };
  if (!checked)
    return deferred
      ? {
          ...base,
          outcome: "unknown",
          summary: "Only closed popup references were present.",
          reason: "Open the popup and rerun.",
        }
      : {
          ...base,
          outcome: "not_applicable",
          summary: "No local ID references in the observed trees.",
        };
  return {
    ...base,
    outcome: "pass",
    summary: "The observed local references have unique eligible targets.",
  };
}

/** Only the settled destination is evidence. A focus sentinel can immediately
 * forward focus to another control. Traverse slots and open shadow trees. */
export function checkFocus(doc: Document): Finding {
  const base = {
    ruleId: "AX06",
    subject: "document",
    scope: "observed focus destination",
    method: "browser",
    assumptions: ["One focus sample in the current document and open shadow roots."],
  } as const;
  let focused = doc.activeElement;
  if (!focused || focused === doc.body || focused === doc.documentElement)
    return { ...base, outcome: "not_applicable", summary: "No focused control in this document." };
  while (focused.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  const subject = locationOf(focused);
  const node = hiddenAncestor(focused);
  if (node)
    return {
      ...base,
      subject,
      outcome: "fail",
      summary: "Focus remains in a hidden or inert subtree.",
      expected: "A destination outside hidden or inert ancestors",
      observed: locationOf(node),
      coverage: { checked: 1 },
    };
  if (focused.localName === "iframe")
    return {
      ...base,
      subject,
      outcome: "unknown",
      summary: "Focus entered a frame.",
      reason: "Check the focused document inside the frame separately.",
    };
  return {
    ...base,
    subject,
    outcome: "pass",
    summary: "The sampled control is outside hidden and inert subtrees.",
    coverage: { checked: 1 },
  };
}
