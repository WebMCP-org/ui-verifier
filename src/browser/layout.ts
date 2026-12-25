import type { Finding } from "../policy/report.ts";
import { locationOf, trees } from "./tree.ts";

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
  const view = canvas.ownerDocument.defaultView;
  const frames = [...canvas.children].filter(
    (el): el is HTMLElement =>
      !!view &&
      el instanceof view.HTMLElement &&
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
    // A document selector cannot descend into a shadow root. The overflow
    // can be several levels below an otherwise correctly sized host.
    for (const el of tree.querySelectorAll(tree === doc ? "body *" : "*")) {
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
