import {
  checkComposition,
  compositionRule,
  type Composition,
  type Placement,
} from "./placement.ts";
import type { Finding } from "../policy/report.ts";

export interface RenderedComposition extends Composition {
  /** A distinct CSS selector for each named part. Transparent wrappers need none. */
  selectors: Readonly<Record<string, string>>;
  facts?: Record<string, boolean>;
  /** Include portals outside the canvas when they are part of the contract. */
  scope?: "canvas" | "document";
  /** Named hosts whose internals must be observable. */
  openRoots?: readonly string[];
}

/** Follow the flattened tree once. An assigned child belongs to the slot,
 * not also to its physical light-DOM parent. Unnamed wrappers are transparent.
 * This function can also run in locator.evaluate(readParts, contract). */
export function readParts(root: Element, contract: RenderedComposition) {
  const names = [...new Set(contract.parts.map(({ part }) => part))];
  const parts: Placement[] = [];
  for (const name of names) {
    if (!Object.hasOwn(contract.selectors, name) || !contract.selectors[name]?.trim())
      return { reason: "Missing selector for " + name + "." };
    root.matches(contract.selectors[name]);
  }
  const open = new Set(contract.openRoots);
  for (const name of open)
    if (!names.includes(name)) throw new Error("Unknown shadow host " + name + ".");
  let reason: string | undefined;
  function visit(node: Element, owner?: string, slot?: string) {
    const matching = names.filter((name) => node.matches(contract.selectors[name]));
    if (matching.length > 1) throw new Error("Selectors overlap for " + matching.join(", ") + ".");
    const [part] = matching;
    if (part) {
      if (open.has(part) && !node.shadowRoot) {
        reason = "Expected an open shadow root for " + part + ".";
        return;
      }
      parts.push({ part, ...(owner && { owner }), ...(owner && slot && { slot }) });
      owner = part;
      slot = undefined;
    }
    if (node instanceof HTMLSlotElement && node.getRootNode() instanceof ShadowRoot) {
      if (node.name) slot = node.name;
      // Assigned text suppresses the fallback too.
      if (node.assignedNodes().length) {
        for (const child of node.assignedElements()) visit(child, owner, slot);
        return;
      }
    }
    for (const child of (node.shadowRoot ?? node).children) visit(child, owner, slot);
  }
  visit(root);
  return reason ? { reason } : { parts };
}

export function checkRenderedComposition(
  canvas: Element,
  subject: string,
  contract: RenderedComposition,
): Finding {
  const base = {
    ruleId: compositionRule,
    subject,
    method: "browser" as const,
    scope: "rendered parts and their nearest named owners",
  };
  try {
    const root = contract.scope === "document" ? canvas.ownerDocument.body : canvas;
    const tree = readParts(root, contract);
    if (!tree.parts)
      return {
        ...base,
        outcome: "unknown",
        summary: "Cannot observe the complete composition.",
        reason: tree.reason,
      };
    return {
      ...checkComposition(subject, contract, tree.parts, contract.facts),
      scope: base.scope,
      assumptions: [
        "CSS selectors identify the declared parts. The flattened tree includes hidden elements and open shadow roots.",
      ],
    };
  } catch (error) {
    return {
      ...base,
      outcome: "error",
      summary: "Cannot inspect the configured composition.",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
