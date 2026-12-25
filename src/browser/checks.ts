/** Public, single-check API for consumers without a Storybook preview. */
import type { Finding } from "../policy/report.ts";
import { inspectReferences } from "./accessibility.ts";
import { inspectTextSpace } from "./text-space.ts";
import { trees } from "./tree.ts";

export { checkAxe } from "./axe.ts";
export { checkFocus } from "./accessibility.ts";
export { checkCanvas, checkLayout } from "./layout.ts";
export { locationOf, trees } from "./tree.ts";

export function checkReferences(doc: Document): Finding {
  return inspectReferences(trees(doc));
}

export function checkTextSpace(doc: Document, ruleId: "LY03" | "LY06", minimum: number): Finding {
  return inspectTextSpace(trees(doc), doc.documentElement.clientWidth, ruleId, minimum);
}
