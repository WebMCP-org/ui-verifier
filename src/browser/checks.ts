import { axeContexts } from "./axe-context.ts";
import type { Finding } from "../policy/report.ts";

/** Structural selectors only. A report must not copy page text, values, or arbitrary IDs. */
export function locationOf(element: Element): string {
  const path: string[] = [];
  for (let item: Element | null = element; item && item !== document.body;) {
    const parent: Element | null = item.parentElement;
    const root = item.getRootNode();
    const siblings = parent?.children ?? (root instanceof ShadowRoot ? root.children : null);
    let selector = item.localName;
    if (siblings && siblings.length > 1)
      selector += `:nth-child(${Array.prototype.indexOf.call(siblings, item) + 1})`;
    path.unshift(selector);
    if (!parent && root instanceof ShadowRoot) {
      path.unshift("::shadow");
      item = root.host;
    } else item = parent;
  }
  return path.join(" > ");
}

export function* trees(root: Document | ShadowRoot): Generator<Document | ShadowRoot> {
  yield root;
  for (const element of root.querySelectorAll("*")) {
    if (element.shadowRoot) yield* trees(element.shadowRoot);
  }
}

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
  if (attr === "for") return node instanceof HTMLLabelElement ? [value] : [];
  if (attr === "list") return node instanceof HTMLInputElement ? [value] : [];
  return value.split(/\s+/);
}

function referenceIssue(node: Element, attr: string, matches: number) {
  if (matches !== 1) return "Expected one target in this tree.";
  if (
    (attr === "for" && node instanceof HTMLLabelElement && !node.control) ||
    (attr === "list" && node instanceof HTMLInputElement && !node.list)
  )
    return "The target is ineligible for this association.";
}

function checkReferenceTree(tree: Document | ShadowRoot) {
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

export function checkReferences(doc: Document): Finding {
  let checked = 0;
  let deferred = 0;
  const issues = [];
  for (const tree of trees(doc)) {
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
  for (let node: Element | null = focused; node;) {
    if (node.matches('[aria-hidden="true" i], [inert], [hidden]'))
      return {
        ...base,
        subject,
        outcome: "fail",
        summary: "Focus remains in a hidden or inert subtree.",
        expected: "A destination outside hidden or inert ancestors",
        observed: locationOf(node),
        coverage: { checked: 1 },
      };
    const root = node.getRootNode();
    node =
      node.assignedSlot ?? node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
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

/** The document can fit perfectly when every meaningful child has collapsed. */
export function checkCanvas(canvas: HTMLElement): Finding {
  const base = {
    ruleId: "canvas",
    subject: locationOf(canvas),
    scope: "top-level story frames",
    method: "browser",
    assumptions: [
      "In-flow HTML children with content and positive height. Portaled content is outside this measurement.",
    ],
  } as const;
  const frames = [...canvas.children].filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement &&
      el.getBoundingClientRect().height >= 12 &&
      !!(el.textContent?.trim() || el.querySelector("button, canvas, img, input, textarea, svg")) &&
      !el.matches('[aria-hidden="true"],[inert]') &&
      getComputedStyle(el).visibility === "visible" &&
      !["absolute", "fixed"].includes(getComputedStyle(el).position),
  );
  if (!frames.length)
    return { ...base, outcome: "not_applicable", summary: "No populated in-flow frame." };
  const widths = frames.map((el) => el.getBoundingClientRect().width);
  return widths.some((width) => width > 0)
    ? { ...base, outcome: "pass", summary: "A populated story frame has positive width." }
    : {
        ...base,
        outcome: "fail",
        summary: "All populated story frames collapsed horizontally.",
        expected: "A positive width",
        observed: "0px",
        witness: { frames: frames.map(locationOf) },
      };
}

export function checkLayout(doc: Document, tolerance: number): Finding {
  const width = doc.documentElement.clientWidth;
  const actual = doc.documentElement.scrollWidth;
  const base = {
    ruleId: "LY01",
    method: "browser",
    scope: "document width",
    subject: "document",
    coverage: { width, scrollWidth: actual },
    assumptions: ["One viewport after fonts settle. Does not certify hidden or clipped content."],
  } as const;
  if (!width)
    return {
      ...base,
      outcome: "unknown",
      summary: "Viewport unavailable.",
      reason: "Render the page in a visible frame.",
    };
  if (actual <= width + tolerance)
    return { ...base, outcome: "pass", summary: `Fits the ${width}px viewport.` };
  const overflow: string[] = [];
  for (const tree of trees(doc)) {
    for (const el of tree.querySelectorAll("body *, :host > *")) {
      const rect = el.getBoundingClientRect();
      if (rect.width && (rect.right > width + tolerance || rect.left < -tolerance)) {
        overflow.push(locationOf(el));
        if (overflow.length === 4) break;
      }
    }
    if (overflow.length === 4) break;
  }
  return {
    ...base,
    outcome: "fail",
    summary: `The page scrolls horizontally by ${actual - width}px.`,
    witness: { overflow },
    expected: `At most ${width + tolerance}px`,
    observed: `${actual}px`,
    steps: [`Set the viewport to ${width}px`, "Compare scrollWidth with clientWidth"],
  };
}

function* proseInputs(tree: Document | ShadowRoot) {
  for (const input of tree.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input[placeholder], textarea[placeholder]",
  )) {
    if (
      input instanceof HTMLInputElement &&
      !["text", "url", "search", "email", "tel", "password"].includes(input.type)
    )
      continue;
    if (input.placeholder.length < 3 || input.maxLength === 1 || input.disabled || input.readOnly)
      continue;
    yield input;
  }
}

function* liveContainers(tree: Document | ShadowRoot) {
  for (const item of tree.querySelectorAll<HTMLElement>(
    '[role="status"], [role="alert"], [aria-live=polite], [aria-live=assertive]',
  )) {
    if (!item.textContent?.trim()) continue;
    for (let box: HTMLElement | null = item; box; box = box.parentElement) {
      if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== "visible")
        yield box;
    }
  }
}

function visibleWidth(target: HTMLElement, viewportWidth: number) {
  if (!target.getClientRects().length || target.closest('[inert], [aria-hidden="true"]')) return;
  const style = getComputedStyle(target);
  if (
    style.visibility !== "visible" ||
    style.opacity === "0" ||
    style.clipPath !== "none" ||
    style.clip !== "auto"
  )
    return;
  const rect = target.getBoundingClientRect();
  if (rect.height < 4 || rect.right <= 0 || rect.left >= viewportWidth) return;

  return rect.width;
}
/**
 * A fitting document can still squeeze an input or a live message down to a sliver.
 * Limit this observation to visible prose inputs and overflowing status ancestors.
 */
export function checkTextSpace(doc: Document, ruleId: "LY03" | "LY06", minimum: number): Finding {
  const targets = new Set<HTMLElement>();
  const select = ruleId === "LY03" ? proseInputs : liveContainers;
  for (const tree of trees(doc)) {
    for (const target of select(tree)) targets.add(target);
  }
  const issues: { element: string; width: number }[] = [];
  let checked = 0;
  const viewportWidth = doc.documentElement.clientWidth;
  for (const target of targets) {
    const width = visibleWidth(target, viewportWidth);
    if (width === undefined) continue;
    checked++;
    if (width < minimum)
      issues.push({ element: locationOf(target), width: Math.round(width * 10) / 10 });
  }
  const scope =
    ruleId === "LY03"
      ? "enabled text entry with a multi-character placeholder"
      : "overflow containing a populated live region";
  const base = {
    ruleId,
    subject: issues[0]?.element ?? "document",
    scope,
    method: "browser",
    coverage: { checked, affected: issues.length },
    assumptions: [
      "Visible HTML boxes at the observed viewport. Width is a design budget, not an accessibility certification.",
    ],
  } as const;
  const [first] = issues;
  if (first)
    return {
      ...base,
      outcome: "fail",
      summary:
        ruleId === "LY03"
          ? "The text input has too little room."
          : "A narrow container clips live content.",
      expected: "Width of at least " + minimum + "px",
      observed: first.width + "px",
      witness: { issues },
    };
  return {
    ...base,
    outcome: checked ? "pass" : "not_applicable",
    summary: checked
      ? "The observed boxes meet the width budget."
      : "No matching visible boxes observed.",
  };
}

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
