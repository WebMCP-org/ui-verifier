import type { Finding } from "../policy/report.ts";
import {
  composedAncestors,
  hiddenAncestor,
  hiddenSelector,
  locationOf,
  type Tree,
} from "./tree.ts";

function* proseInputs(tree: Tree) {
  for (const input of tree.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input[placeholder], textarea[placeholder]",
  )) {
    if (
      input.localName === "input" &&
      !["text", "url", "search", "email", "tel", "password"].includes(input.type)
    )
      continue;
    if (
      input.placeholder.length < 3 ||
      input.maxLength === 1 ||
      input.matches(":disabled") ||
      input.readOnly
    )
      continue;
    yield input;
  }
}

/** Check for rendered message content without putting its text in evidence.
 * A slot may project text nodes as well as elements, including nested slots. */
function populated(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return Boolean(node.textContent?.trim());
  const view = node.ownerDocument?.defaultView;
  if (view && node instanceof view.Element) {
    if (node.matches(hiddenSelector + ", script, style, template")) return false;
    if (node instanceof view.HTMLSlotElement)
      return node.assignedNodes({ flatten: true }).some(populated);
    if (node.shadowRoot) return populated(node.shadowRoot);
  }
  for (const child of node.childNodes) if (populated(child)) return true;
  return false;
}

function* liveContainers(tree: Tree) {
  for (const item of tree.querySelectorAll(
    '[role="status"], [role="alert"], [aria-live=polite], [aria-live=assertive]',
  )) {
    if (hiddenAncestor(item) || !populated(item)) continue;

    for (const box of composedAncestors(item)) {
      if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== "visible")
        yield box;
    }
  }
}

function visibleWidth(target: Element, viewportWidth: number) {
  if (
    hiddenAncestor(target) ||
    !target.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  )
    return;
  const style = getComputedStyle(target);
  if (style.clipPath !== "none" || style.clip !== "auto") return;
  const rect = target.getBoundingClientRect();
  if (rect.height < 4 || rect.right <= 0 || rect.left >= viewportWidth) return;

  return rect.width;
}
/**
 * A fitting document can still squeeze an input or a live message down to a sliver.
 * Limit this observation to visible prose inputs and overflowing status ancestors.
 */
export function inspectTextSpace(
  roots: Iterable<Tree>,
  viewportWidth: number,
  ruleId: "LY03" | "LY06",
  minimum: number,
): Finding {
  const targets = new Set<Element>();
  const select = ruleId === "LY03" ? proseInputs : liveContainers;
  for (const tree of roots) {
    for (const target of select(tree)) targets.add(target);
  }
  const issues: { element: string; width: number }[] = [];
  let checked = 0;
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
