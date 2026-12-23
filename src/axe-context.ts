import type { NodeResult } from "axe-core";

// The engine can see page text and axe diagnostics. Neither should end up
// in evidence. Classify each reported node once, never pass through check data.
const contrastReasons = [
  "bgImage",
  "bgGradient",
  "imgNode",
  "bgOverlap",
  "fgAlpha",
  "elmPartiallyObscured",
  "elmPartiallyObscuring",
  "outsideViewport",
  "equalRatio",
  "shortTextContent",
  "nonBmp",
  "pseudoContent",
  "colorParse",
] as const;

function context(rule: string, node: NodeResult) {
  if (rule === "color-contrast") {
    for (const check of [...node.any, ...node.all, ...node.none]) {
      const key: unknown = check.data?.messageKey;
      const matched = contrastReasons.find((name) => name === key);
      if (matched) return matched;
    }
  }
  const el = node.element;
  if (el && rule === "aria-hidden-focus") {
    if (el.tabIndex >= 0 && !el.childNodes.length && el.matches('[aria-hidden="true" i]'))
      return "emptyTabStop";
    return "hiddenSubtree";
  }
  if (el && rule === "label-content-name-mismatch") {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let hidden = false;
    let exposed = false;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.textContent?.trim()) continue;
      if (text.parentElement?.closest('[aria-hidden="true" i]')) hidden = true;
      else exposed = true;
    }
    if (hidden) return exposed ? "mixedText" : "hiddenText";
    if (el.hasAttribute("aria-describedby") || el.hasAttribute("aria-description"))
      return "withDescription";
    return "label";
  }
  return "other";
}

export type AxeContext = ReturnType<typeof context>;

export function axeContexts(rule: string, nodes: NodeResult[]) {
  const counts: Partial<Record<AxeContext, number>> = {};
  for (const node of nodes) {
    const key = context(rule, node);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}
