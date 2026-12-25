import { Unsupported } from "../tsx.ts";
import { memoModel, type Scope } from "./projection.ts";
import { checkReuse } from "./reuse.ts";

export type { Scope };

function metadata(subject: string, scope: Scope) {
  return {
    schemaVersion: 1,
    ruleId: "RC01",
    method: "formula",
    scope,
    subject,
  } as const;
}

export function inputError(subject: string, scope: Scope, reason: string) {
  return {
    ...metadata(subject, scope),
    outcome: "error",
    summary: "Cannot check memo reuse.",
    reason,
  } as const;
}

/** Check only the supported binding fragment. Missing evidence never counts as coverage. */
export function checkMemo(text: string, subject: string, scope: Scope = "direct-bindings") {
  try {
    return { ...metadata(subject, scope), ...checkReuse(memoModel(text, scope)) };
  } catch (error) {
    if (error instanceof SyntaxError) return inputError(subject, scope, error.message);
    if (!(error instanceof Unsupported)) throw error;
    return {
      ...metadata(subject, scope),
      outcome: "unknown",
      summary: "Unsupported memo binding.",
      reason: error.message,
    } as const;
  }
}
