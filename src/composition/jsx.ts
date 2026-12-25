import { compositionRule, verifyComposition, type SourceComposition } from "./placement.ts";
import type { Finding } from "../policy/report.ts";
import { Unsupported } from "../tsx.ts";
import { project } from "./projection.ts";

export interface JsxComposition extends SourceComposition {
  /** The named, top-level function or arrow returning the JSX. */
  component: string;
  maxCases?: number;
}

/** Read-only discovery. These are syntactic observations, never obligations.
 * A caller must separately decide what should be required and review guards. */
export function proposeJsxComposition(text: string, component: string) {
  try {
    const { occurrences } = project(text, component);
    return { kind: "proposal" as const, component, occurrences };
  } catch (error) {
    return {
      kind: "unknown" as const,
      component,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export function checkJsxComposition(
  text: string,
  subject: string,
  contract: JsxComposition,
): Finding {
  const base = {
    ruleId: compositionRule,
    subject,
    scope: "explicit JSX slots",
    method: "formula" as const,
  };
  try {
    if (!contract?.component?.trim() || !Array.isArray(contract.parts))
      throw new Error("Supply a component and its declared parts.");
    const { occurrences } = project(text, contract.component, contract);
    const result = verifyComposition(subject, contract, occurrences, contract.maxCases);
    return {
      ...result,
      scope: base.scope + " of " + contract.component,
      assumptions: [
        ...(result.assumptions ?? []),
        "Only named JSX written in this return tree and its const aliases is checked. Component internals and external values are opaque.",
      ],
    };
  } catch (error) {
    const unsupported = error instanceof Unsupported;
    return {
      ...base,
      outcome: unsupported ? "unknown" : "error",
      summary: unsupported ? "Unsupported composition." : "Invalid composition input.",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
