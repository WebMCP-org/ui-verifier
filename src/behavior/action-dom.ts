import { checkActionTrace, intentContract } from "./actions.ts";
import type { Finding } from "../policy/report.ts";

export interface ActionTarget {
  /** CSS selectors within an isolated story fixture, never executable strings. */
  first: string;
  next: string;
  selected: string;
  invoke: string;
  /** Log container with one direct child per callback, including repeats. */
  committed: string;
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
    contract: intentContract,
    subject: action.invoke,
    method: "browser",
    scope: "selected record",
    steps: [
      `Select ${first}`,
      `Select ${next}`,
      `Activate ${action.invoke}`,
      `Read ${action.committed}`,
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
  const visible = (selector: string) => {
    const node = unique(selector);
    if (
      node?.getClientRects().length &&
      node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      return node;
  };
  const click = async (selector: string) => {
    signal.throwIfAborted();
    const button = visible(selector);
    if (!button || button.matches(':disabled, [aria-disabled="true"]')) return false;
    button.click();
    await painted(signal);
    return true;
  };
  const effects = () => {
    const log = unique(action.committed);
    if (!log || [...log.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()))
      return;
    return Array.from(log.children, (node) => node.textContent?.trim() ?? "");
  };
  const value = (selector: string) => visible(selector)?.innerText.trim();
  if (first === next || !(await click(action.first)) || value(action.selected) !== first)
    return missing("The initial selection was not observed.");
  const initial = effects();
  if (!initial) return missing("Observe callbacks in a dedicated log.");
  const button = unique(action.invoke);
  if (!button || !(await click(action.next)) || value(action.selected) !== next)
    return missing("The second selection was not observed.");
  if (button !== unique(action.invoke)) return missing("The action remounted between selections.");
  const before = effects();
  if (!before) return missing("Observe each callback in a dedicated log.");
  const displayed = value(action.selected);
  if (!(await click(action.invoke))) return missing("The action must be visible and enabled.");
  return checkActionTrace(
    action.invoke,
    {
      records: action.records,
      steps: [
        { action: `Select ${first}`, target: null },
        { action: `Select ${next}`, target: null },
        { action: `Activate ${action.invoke} and inspect the callback log`, target: next },
      ],
    },
    [{ effects: initial }, { effects: before }, { displayed, effects: effects() }],
    "browser",
  );
}
