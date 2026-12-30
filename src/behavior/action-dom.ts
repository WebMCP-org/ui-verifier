import { checkActionTrace, intentContract } from "./actions.ts";
import type { Finding } from "../policy/report.ts";

/** Strings are relative to the canvas. An explicit host scopes only this
 * lookup to its open shadow root, even when other controls live outside. */
type ActionSelector = string | { host: string; selector: string };

function describe(target: ActionSelector) {
  return typeof target === "string" ? target : `${target.selector} inside ${target.host}`;
}

export interface ActionTarget {
  /** CSS selectors within an isolated story fixture, never executable strings. */
  first: ActionSelector;
  next: ActionSelector;
  selected: ActionSelector;
  invoke: ActionSelector;
  /** Log container with one direct child per callback, including repeats. */
  committed: ActionSelector;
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
  const invoke = describe(action.invoke);
  const base = {
    ruleId: "ST08",
    contract: intentContract,
    subject: invoke,
    method: "browser",
    scope: "selected record",
    steps: [
      `Select ${first}`,
      `Select ${next}`,
      `Activate ${invoke}`,
      `Read ${describe(action.committed)}`,
    ],
    assumptions: ["Local test fixture with a synchronous, publicly rendered action result."],
  } as const;
  let unavailableHost: string | undefined;
  const missing = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: "Cannot verify the action target.",
    reason: unavailableHost
      ? `Select one ${unavailableHost} host with an open shadow root.`
      : reason,
  });
  const unique = (target: ActionSelector) => {
    let scope: HTMLElement | ShadowRoot = root;
    if (typeof target !== "string") {
      const hosts = root.querySelectorAll(target.host);
      const shadow = hosts.length === 1 && hosts[0]?.shadowRoot;
      if (!shadow) {
        unavailableHost = target.host;
        return;
      }
      scope = shadow;
    }
    const selector = typeof target === "string" ? target : target.selector;
    const matches = scope.querySelectorAll<HTMLElement>(selector);
    if (matches.length === 1) return matches[0];
  };
  const visible = (selector: ActionSelector) => {
    const node = unique(selector);
    if (
      node?.getClientRects().length &&
      node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      return node;
  };
  const click = async (selector: ActionSelector) => {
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
  const value = (selector: ActionSelector) => visible(selector)?.innerText.trim();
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
    invoke,
    {
      records: action.records,
      steps: [
        { action: `Select ${first}`, target: null },
        { action: `Select ${next}`, target: null },
        { action: `Activate ${invoke} and inspect the callback log`, target: next },
      ],
    },
    [{ effects: initial }, { effects: before }, { displayed, effects: effects() }],
    "browser",
  );
}
