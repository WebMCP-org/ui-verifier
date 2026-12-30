import type { Finding } from "../policy/report.ts";

export interface ProgressPlan {
  /** Reviewed operation names. Use synthetic labels, never a URL or response. */
  held: string;
  independent: string;
}

export interface ProgressTrace {
  /** The fixture has actually received and held the matching request. */
  whileHeld?: { held?: boolean; started?: boolean; available?: boolean };
  /** The held reply was released and the host observed the resulting state. */
  afterRelease?: { settled?: boolean; started?: boolean; available?: boolean };
}

export const progressContract = { id: "screen/independent-progress", version: "1.0.0" } as const;

/** Compare two checkpoints of one cold action. A timeout alone cannot tell
 * a late operation from a late render, a missing observer or a cache hit. */
export function checkProgress(
  subject: string,
  { held, independent }: ProgressPlan,
  trace: ProgressTrace,
  method: "bounded" | "browser" = "bounded",
): Finding {
  const base = {
    ruleId: "AS02",
    contract: progressContract,
    subject,
    method,
    scope: "independent progress during a controlled reply",
    steps: [
      subject,
      `Hold the ${held} reply and check ${independent}`,
      `Release the ${held} reply and check again`,
    ],
    assumptions: [
      "Both operations are required for this cold action. The host observes starts separately from usable results.",
    ],
  };
  if (!held.trim() || !independent.trim() || held.trim() === independent.trim())
    return { ...base, outcome: "error", summary: "Name two distinct operations." };
  const unknown = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: `Could not verify ${independent} while waiting for ${held}.`,
    reason,
  });
  const before = trace.whileHeld;
  const after = trace.afterRelease;
  if (before?.held !== true)
    return unknown(`Confirm the fixture received and held the ${held} reply for this action.`);
  if (after?.settled !== true)
    return unknown(
      `Release ${held} and observe the settled screen before comparing the two states.`,
    );
  if (after.started !== true || typeof before.started !== "boolean")
    return unknown(
      `Record the start of ${independent} at the operation boundary. Check for cached data.`,
    );
  if (typeof before.available !== "boolean" || typeof after.available !== "boolean")
    return unknown(`Observe whether ${independent} is usable at both checkpoints.`);
  if (!before.started && before.available)
    return unknown(`Found ${independent} without a matching start. Use a fresh fixture.`);

  const evidence = {
    ...base,
    expected: `Users can access ${independent} before and after the ${held} reply.`,
    witness: {
      startedDuringHold: before.started,
      availableDuringHold: before.available,
      availableAfterRelease: after.available,
    },
  };
  if (!before.started)
    return {
      ...evidence,
      outcome: "fail",
      summary: `The request for ${independent} started only after the ${held} reply was released.`,
      observed: "The operation had not started at the first checkpoint.",
      reason: "Inspect the trigger and any dependency on the pending result.",
    };
  if (!before.available)
    return {
      ...evidence,
      outcome: "fail",
      summary: after.available
        ? `The request started in time but users could access ${independent} only after the ${held} reply.`
        : `The request started but users could not access ${independent} at either checkpoint.`,
      observed: `The operation started while ${held} was pending.`,
      reason: "Check the independent reply and the loading state that controls its display.",
    };
  if (!after.available)
    return {
      ...evidence,
      outcome: "fail",
      summary: `Users lost access to ${independent} after the ${held} reply.`,
      observed: "The result was usable at the first checkpoint only.",
    };
  return {
    ...evidence,
    outcome: "pass",
    summary: `Users could access ${independent} before and after the ${held} reply.`,
  };
}
