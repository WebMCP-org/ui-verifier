import type { Finding } from "../policy/report.ts";

export const quantityContract = { id: "quantity/single-0-2", version: "1.0.0" } as const;

export const quantityActions = Object.freeze([
  "increment",
  "decrement",
  "reset",
  "disable",
  "enable",
] as const);
export type Action = (typeof quantityActions)[number];

export interface QuantityState {
  quantity: number;
  stored: number;
  disabled: boolean;
}
export type Transition = (state: Readonly<QuantityState>, action: Action) => QuantityState;

export interface QuantityView {
  quantity: number;
  disabled: boolean;
  entries: string[];
}

export interface QuantityDriver {
  start(): Promise<void>;
  act(action: Action): Promise<void>;
  read(): Promise<QuantityView | undefined>;
  dispose(): Promise<void>;
}

function initial() {
  return { quantity: 0, stored: 0, disabled: false };
}

function goal(before: Pick<QuantityState, "quantity" | "disabled">, action: Action) {
  let { quantity, disabled } = before;
  switch (action) {
    case "increment":
      if (!disabled) quantity = Math.min(2, quantity + 1);
      break;
    case "decrement":
      if (!disabled) quantity = Math.max(0, quantity - 1);
      break;
    case "disable":
      disabled = true;
      break;
    case "enable":
      disabled = false;
      break;
    case "reset":
      quantity = 0;
      break;
  }
  return { quantity, disabled };
}

function submissionAgrees({ quantity, disabled, entries }: QuantityView) {
  return disabled ? entries.length === 0 : entries.length === 1 && entries[0] === String(quantity);
}

function matches(expected: Pick<QuantityState, "quantity" | "disabled">, actual: QuantityView) {
  return actual.quantity === expected.quantity && actual.disabled === expected.disabled;
}

export function checkQuantityModel(step: Transition, maxDepth = Infinity): Finding {
  const queue: { state: QuantityState; trace: Action[] }[] = [{ state: initial(), trace: [] }];
  const key = ({ quantity, stored, disabled }: QuantityState) =>
    [quantity, stored, disabled].join("/");
  const visited = new Set([key(initial())]);
  let transitions = 0;
  let truncated = false;
  const coverage = () => ({ states: visited.size, transitions, representable: 18 });
  const base = {
    contract: quantityContract,
    ruleId: "FC01",
    subject: "quantity",
    scope: "declared 0–2 transition system",
    assumptions: [
      "The state consists only of displayed quantity, stored quantity and disabled state. The model makes no browser claim.",
    ],
  } as const;
  for (const { state, trace } of queue) {
    if (trace.length >= maxDepth) {
      truncated = true;
      continue;
    }
    for (const action of quantityActions) {
      const expected = goal(state, action);
      const next = step(Object.freeze({ ...state }), action);
      transitions++;
      const steps = [...trace, action];
      const view = { ...next, entries: next.disabled ? [] : [String(next.stored)] };
      if (!matches(expected, view) || next.stored !== next.quantity || !submissionAgrees(view)) {
        return {
          ...base,
          outcome: "fail",
          method: "model",
          summary: "Shortest trace to an inconsistent quantity state.",
          steps,
          coverage: coverage(),
          witness: { before: state, after: next, action },
          expected: JSON.stringify({ ...expected, stored: expected.quantity }),
          observed: JSON.stringify(next),
        };
      }
      if (!visited.has(key(next))) {
        visited.add(key(next));
        queue.push({ state: next, trace: steps });
      }
    }
  }
  if (truncated)
    return {
      ...base,
      outcome: "unknown",
      method: "bounded",
      coverage: coverage(),
      summary: "The reachable graph was not closed.",
      reason: `Reached the depth limit of ${maxDepth}.`,
    };
  return {
    ...base,
    outcome: "pass",
    method: "model",
    coverage: coverage(),
    summary:
      "All reachable transitions in this model preserve the declared effects and submission value.",
  };
}

/** Re-enable after both a populated value and a reset, so omission cannot hide stale state. */
export const quantityTrace: readonly Action[] = [
  "increment",
  "reset",
  "increment",
  "disable",
  "increment",
  "decrement",
  "enable",
  "increment",
  "increment",
  "decrement",
  "disable",
  "reset",
  "enable",
  "decrement",
  "reset",
];

export async function replayQuantity(
  driver: QuantityDriver,
  subject: string,
  trace = quantityTrace,
): Promise<Finding[]> {
  const base = {
    contract: quantityContract,
    subject,
    method: "browser",
    scope: "one named, single-value quantity from 0 to 2",
    assumptions: [
      "Compare visible input, disabled state and all FormData entries for the declared name after each action.",
    ],
  } as const;
  const steps: Action[] = [];
  let expected = goal(initial(), "reset");
  const findings = new Map<string, Finding>();
  const checks = { FC01: 0, FC02: 0, FC03: 0, WR02: 0 };
  let unavailable = false;
  try {
    await driver.start();
    for (const action of [undefined, ...trace]) {
      if (action) {
        steps.push(action);
        expected = goal(expected, action);
        await driver.act(action);
      }
      const view = await driver.read();
      if (!view) {
        unavailable = true;
        break;
      }
      function observe(ruleId: keyof typeof checks, ok: boolean, description: string) {
        checks[ruleId]++;
        if (ok || findings.has(ruleId)) return;
        const entries = expected.disabled ? [] : [String(expected.quantity)];
        findings.set(ruleId, {
          ...base,
          ruleId,
          outcome: "fail",
          summary: description,
          steps: [...steps],
          expected: JSON.stringify({ ...expected, entries }),
          observed: JSON.stringify(view),
          witness: { action: action ?? "start", view },
        });
      }
      observe("FC01", submissionAgrees(view), "The displayed value and form entries disagree.");
      if (action === "reset")
        observe(
          "FC02",
          view.quantity === 0 && submissionAgrees(view),
          "Reset did not restore the declared value and entry.",
        );
      if (expected.disabled || action === "enable")
        observe(
          "FC03",
          matches(expected, view) && submissionAgrees(view),
          "Disabling or re-enabling changed the expected value or entry.",
        );
      observe(
        "WR02",
        matches(expected, view),
        "An action did not produce the required public state.",
      );
      if (!matches(expected, view)) break;
    }
  } finally {
    await driver.dispose();
  }
  const completed = !unavailable && steps.length === trace.length;
  return Object.entries(checks).map(([ruleId, count]): Finding => {
    const violation = findings.get(ruleId);
    if (violation) return { ...violation, coverage: { checks: count } };
    if (!completed || !count)
      return {
        ...base,
        ruleId,
        outcome: "unknown",
        steps,
        coverage: { checks: count },
        summary: "Required quantity evidence is incomplete.",
        reason: unavailable
          ? "No independent input or form observation."
          : "The trace did not reach every required action.",
      };
    return {
      ...base,
      ruleId,
      outcome: "pass",
      steps,
      coverage: { checks: count },
      summary: "The observed trace satisfied this check.",
    };
  });
}
