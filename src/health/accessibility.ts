import type { AxeContext } from "../browser/axe-context.ts";

export const contextNames = {
  bgImage: "Background image",
  bgGradient: "Background gradient",
  imgNode: "Image in the background",
  bgOverlap: "Overlapping layers",
  fgAlpha: "Translucent text",
  elmPartiallyObscured: "Partially covered text",
  elmPartiallyObscuring: "Text covers another element",
  outsideViewport: "Outside the viewport",
  equalRatio: "Matching foreground and background",
  shortTextContent: "Single character",
  nonBmp: "Symbol or emoji",
  pseudoContent: "Background painted by a pseudo-element",
  colorParse: "Unrecognized color",
  emptyTabStop: "Empty hidden tab stop",
  hiddenSubtree: "Hidden subtree",
  mixedText: "Label with an aria-hidden text fragment",
  hiddenText: "All text inside aria-hidden content",
  withDescription: "Control with a separate description",
  label: "Visible label",
  other: "Review in context",
} satisfies Record<AxeContext, string>;

// Restrict the downloadable report to a fixed vocabulary of node counts.
// An older run can name a check without saying which context it occurred in.
export function readContexts(
  witness: unknown,
): { key: keyof typeof contextNames; count: number }[] | undefined {
  if (!witness || typeof witness !== "object" || !("contexts" in witness)) return;
  const { contexts } = witness;
  if (!contexts || typeof contexts !== "object") return;
  const known = (key: string): key is AxeContext => Object.hasOwn(contextNames, key);
  const counts = Object.keys(contexts)
    .filter(known)
    .flatMap((key) => {
      const count: unknown = Reflect.get(contexts, key);
      return typeof count === "number" && Number.isSafeInteger(count) && count > 0
        ? [{ key, count }]
        : [];
    });
  return counts.length ? counts : undefined;
}
