import { isRecord, records } from "../json.ts";
import type { Finding } from "../policy/report.ts";
import { readParts, type RenderedComposition } from "./dom.ts";
import { checkComposition, compositionRule, type Placement } from "./placement.ts";

export interface Checkpoint {
  canvasElement: Element;
  /** Confirm the boundary independently, for example from an outstanding request. */
  reached: boolean;
}

// The story and the target may have been built separately. Compare the same
// declaration without putting CSS selectors or DOM content in a play report.
export async function contractRevision(contract: RenderedComposition) {
  const bytes = new TextEncoder().encode(JSON.stringify(contract));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest, 0, 8), (n) => n.toString(16).padStart(2, "0")).join("");
}

const problems = {
  pending: "Confirm this point in the interaction before recording the screen.",
  detached: "Record the connected story canvas before the story is removed.",
  partial: "Supply a selector for every part and expose the declared shadow roots.",
  invalid: "Check the CSS selectors, overlapping matches and declared shadow hosts.",
  missing: "Record one complete projection of the declared parts.",
};

/** Read synchronously. A subsequent await may let the application repair the tree. */
export function captureCheckpoint(contract: RenderedComposition, observation: unknown) {
  if (!isRecord(observation) || observation.reached !== true) return { problem: "pending" };
  const canvas = observation.canvasElement;
  if (typeof Element === "undefined" || !(canvas instanceof Element) || !canvas.isConnected)
    return { problem: "detached" };
  try {
    const root = contract.scope === "document" ? canvas.ownerDocument.body : canvas;
    const tree = readParts(root, contract);
    return tree.parts ? { reached: true, parts: tree.parts } : { problem: "partial" };
  } catch {
    // A DOMException can contain the selector or text from the page.
    return { problem: "invalid" };
  }
}

// Slots are read from the DOM. Keep an unexpected assignment distinguishable
// from both a default slot and every declared slot, without sharing its name.
function placements(contract: RenderedComposition, value: unknown) {
  if (!records(value)) return;
  const names = new Set(contract.parts.map((p) => p.part));
  const slots = new Set(contract.parts.map((p) => p.slot ?? "children"));
  let other = "(undeclared slot)";
  while (slots.has(other)) other += "*";
  const parts: Placement[] = [];
  for (const { part, owner, slot } of value) {
    if (typeof part !== "string" || !names.has(part)) return;
    if (owner !== undefined && (typeof owner !== "string" || !names.has(owner))) return;
    if (slot !== undefined && (!owner || typeof slot !== "string" || !slot)) return;
    parts.push({
      part,
      ...(owner && { owner }),
      ...(slot && { slot: slots.has(slot) ? slot : other }),
    });
  }
  return parts;
}

export function checkCheckpoint(subject: string, contract: RenderedComposition, value: unknown) {
  const raw = isRecord(value) ? value : {};
  const parts =
    raw.reached === true && raw.problem === undefined && placements(contract, raw.parts);
  const scope = "flattened tree at the named interaction step, including hidden parts";
  if (parts) {
    const finding = checkComposition(subject, contract, parts, contract.facts);
    if (finding.outcome === "fail") {
      const matches = parts.filter(({ part }) => part === finding.witness?.part);
      if (!matches.length) finding.reason = `Missing from ${finding.expected}.`;
      else if (finding.expected === "absent")
        finding.reason = `This state excludes the part found at ${finding.observed}.`;
      else if (matches.length > 1)
        finding.reason = `Expected one at ${finding.expected}. Found ${matches.length} copies.`;
      else finding.reason = `Expected ${finding.expected}. Found ${finding.observed}.`;
    }
    return { data: { reached: true, parts }, finding: { ...finding, scope } };
  }
  const problem = Object.entries(problems).find(([key]) => key === raw.problem);
  const [code, reason] = problem ?? ["missing", problems.missing];
  const finding: Finding = {
    ruleId: compositionRule,
    method: "browser",
    subject,
    scope,
    outcome: code === "invalid" ? "error" : "unknown",
    summary: "Cannot observe this composition.",
    reason,
  };
  return { data: { problem: code }, finding };
}
