import { isStringList, records } from "../json.ts";
import type { Finding } from "../policy/report.ts";

export const intentContract = { id: "action/selected-record", version: "2.0.0" } as const;

/** Reviewed expectations. Only synthetic record IDs and replay instructions go here. */
export interface ActionPlan {
  records: readonly string[];
  steps: readonly {
    action: string;
    /** null means this step must not cause an effect, e.g. Enter while loading. */
    target: string | null;
  }[];
}

export interface ActionObservation {
  /** Identity seen by the user immediately before activation. */
  displayed?: string;
  /** Independent, cumulative callback log after settling. An absent log is not an empty log. */
  effects?: readonly string[];
}

/** Check every prefix. A late action, a duplicate and a wrong target can all
 * leave the same last value on screen. Do not export untrusted DOM text. */
export function checkActionTrace(
  subject: string,
  plan: ActionPlan,
  observations: readonly ActionObservation[],
  method: "bounded" | "browser" = "bounded",
): Finding {
  const base = {
    ruleId: "ST08",
    contract: intentContract,
    subject,
    scope: "displayed selection and ordered effects per intent",
    method,
    assumptions: [
      "The adapter captures each effect once in order and settles before each observation.",
      "One step can include a repeated activation of the same intent.",
    ],
  };
  const ids = new Set(Array.isArray(plan?.records) ? plan.records : []);
  if (
    !ids.size ||
    ids.size !== plan.records.length ||
    !isStringList(plan.records) ||
    plan.records.some((id) => !id.trim()) ||
    !records(plan.steps) ||
    !plan.steps.length ||
    plan.steps.some(
      (step) =>
        typeof step?.action !== "string" ||
        !step.action.trim() ||
        (step.target !== null && !ids.has(step.target)),
    ) ||
    !Array.isArray(observations) ||
    observations.length > plan.steps.length
  )
    return { ...base, outcome: "error", summary: "Invalid action plan or extra observation." };

  const expected: string[] = [];
  const steps: string[] = [];
  let observed: readonly string[] = [];
  for (const [index, { action, target }] of plan.steps.entries()) {
    steps.push(action);
    if (target !== null) expected.push(target);
    const { displayed, effects } = observations[index] ?? {};
    const visible = displayed !== undefined && ids.has(displayed) ? displayed : undefined;
    const evidence = {
      ...base,
      steps,
      coverage: {
        checkpoints: index + 1,
        planned: plan.steps.length,
        ...(Array.isArray(effects) && { effects: effects.length }),
      },
    };
    const unknown = (reason: string): Finding => ({
      ...evidence,
      outcome: "unknown",
      summary: "Action evidence is incomplete.",
      reason,
    });
    if (!Array.isArray(effects))
      return unknown("Observe the independent effect log after this step.");
    observed = effects;
    const recognized = isStringList(effects) && effects.every((id) => ids.has(id));
    const mismatch = (
      summary: string,
      observed: string,
      wanted = target ?? "no action",
    ): Finding => ({
      ...evidence,
      outcome: "fail",
      summary,
      expected: wanted,
      observed,
      witness: {
        checkpoint: index + 1,
        displayed: visible,
        expected,
        effects: effects.map((id) => (ids.has(id) ? id : null)),
      },
    });
    if (effects.length !== expected.length)
      return mismatch(
        effects.length > expected.length
          ? "An extra action fired."
          : "A required action was missing.",
        effects.length + (effects.length === 1 ? " effect" : " effects"),
        expected.length + (expected.length === 1 ? " effect" : " effects"),
      );
    if (!recognized) return unknown("An effect could not be mapped to a declared fixture record.");
    const wrong = expected.findIndex((id, i) => effects[i] !== id);
    if (wrong !== -1)
      return mismatch("An action used the wrong record.", effects[wrong]!, expected[wrong]);
    if (target !== null) {
      if (!visible) return unknown("Identify the displayed record before activation.");
      if (visible !== target)
        return mismatch("The displayed record did not match the intent.", visible);
    }
  }
  return {
    ...base,
    steps,
    outcome: "pass",
    coverage: { checkpoints: steps.length, planned: plan.steps.length, effects: expected.length },
    summary: expected.length
      ? "Each intended action reached its displayed record once."
      : "No action fired while blocked.",
    expected: expected.at(-1) ?? "no action",
    observed: observed.at(-1) ?? "no action",
    witness: { expected, effects: [...observed] },
  };
}
