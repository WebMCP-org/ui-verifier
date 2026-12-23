import type { Finding } from "./report.ts";

export interface ActionTarget {
  /** CSS selectors within an isolated story fixture, never executable strings. */
  first: string;
  next: string;
  selected: string;
  invoke: string;
  result: string;
  /** Only these fixture identifiers may leave the preview. */
  records: [string, string];
}

export function painted(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const cancel = () => {
      cancelAnimationFrame(frame);
      reject(signal.reason);
    };
    signal.addEventListener("abort", cancel, { once: true });
    const frame = requestAnimationFrame(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    });
  });
}

export async function checkAction(
  root: HTMLElement,
  action: ActionTarget,
  signal: AbortSignal,
): Promise<Finding> {
  const [first, next] = action.records;
  const base = {
    ruleId: "ST08",
    subject: action.invoke,
    method: "browser",
    scope: "selected record",
    steps: [
      `Select ${first}`,
      `Select ${next}`,
      `Activate ${action.invoke}`,
      `Read ${action.result}`,
    ],
    assumptions: ["Local test fixture with a synchronous, publicly rendered action result."],
  } as const;
  const missing = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: "Cannot verify the action target.",
    reason,
  });
  const unique = (selector: string) => {
    const matches = root.querySelectorAll<HTMLElement>(selector);
    if (matches.length === 1) return matches[0];
  };
  const click = async (selector: string) => {
    signal.throwIfAborted();
    const button = unique(selector);
    if (
      !button ||
      button.matches(':disabled, [aria-disabled="true"]') ||
      !button.getClientRects().length
    )
      return false;
    button.click();
    await painted(signal);
    return true;
  };
  const value = (selector: string) => unique(selector)?.textContent?.trim();
  if (first === next || !(await click(action.first)) || value(action.selected) !== first)
    return missing("The initial selection was not observed.");
  const button = unique(action.invoke);
  if (!button || !(await click(action.next)) || value(action.selected) !== next)
    return missing("The second selection was not observed.");
  if (button !== unique(action.invoke)) return missing("The action remounted between selections.");
  if (value(action.result) !== "")
    return missing("The result must be empty before activating the action.");
  if (!(await click(action.invoke))) return missing("The action must be visible and enabled.");
  const observed = value(action.result);
  if (!observed || !action.records.includes(observed))
    return missing("No recognized fixture result was observed.");
  return {
    ...base,
    outcome: observed === next ? "pass" : "fail",
    expected: next,
    observed,
    summary:
      observed === next
        ? "The action used the selected record."
        : "The action used the previous record.",
    ...(observed !== next && { witness: { first, next, observed } }),
  };
}
