import { setTimeout } from "node:timers/promises";
import type { Locator } from "playwright";
import type { Finding } from "../policy/report.ts";
import { assessEarlyClick, assessPress, pressFinding, type PressTrace } from "../behavior/press.ts";
import { watchPress } from "./press-dom.ts";
import { waitForPaint } from "./ready.ts";

export interface PressOptions {
  key?: "Enter" | "Space";
  /** Allow focus forwarding and popup transitions to finish after each key. */
  settleMs?: number;
  /** Use a fixture's completion signal in place of the default settling interval. */
  settle?: (key: "Enter" | "Space" | "Escape") => Promise<void>;
  /** Set false for a surface which must stay open. */
  escape?: boolean;
  /** The intended return control when a workflow replaces its opener. */
  returnTo?: Locator;
  timeout?: number;
}

export function pressTiming({ timeout = 15000, settleMs = 250 }: PressOptions) {
  if (
    !Number.isSafeInteger(settleMs) ||
    settleMs < 0 ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 120000 ||
    settleMs >= timeout
  )
    throw new Error("Use a nonnegative settling interval below the timeout in milliseconds.");
  return { timeout, settleMs };
}

/** Send trusted keys to a mounted, disposable browser fixture. This checks
 * persistence of focus, independently of tab order and the action's effect. */
export async function checkPressFocus(
  control: Locator,
  options: PressOptions = {},
): Promise<Finding> {
  const { timeout, settleMs } = pressTiming(options);
  const key = options.key ?? "Enter";
  const page = control.page();
  const settle = options.settle ?? (() => setTimeout(settleMs));
  // An exit transition can outlast the first sample. Give forwarding
  // sentinels and closing portals a chance to hand off focus.
  async function sample<T>(read: () => Promise<T>, pending: (value: T) => boolean) {
    const until =
      performance.now() + (options.settle ? 0 : Math.max(0, Math.min(timeout, 1000) - settleMs));
    let value = await read();
    while (pending(value) && performance.now() < until) {
      await setTimeout(50);
      value = await read();
    }
    return value;
  }
  if (key !== "Enter" && key !== "Space") throw new Error("Choose Enter or Space.");
  if (options.returnTo && (options.returnTo.page() !== page || options.escape === false))
    throw new Error("An Escape return target must be on the same page and Escape must be enabled.");
  const unknown = (reason: string) => pressFinding("unknown", reason);
  if (
    (await control.count()) !== 1 ||
    !(await control.isVisible()) ||
    !(await control.isEnabled({ timeout }))
  )
    return unknown("Choose one visible, enabled activation control.");
  // Pin the node before focus. A focus handler can replace it or reorder
  // sibling controls while a positional locator still resolves.
  await using element = await control.elementHandle({ timeout });
  if (!element) return unknown("The control disappeared before it received focus.");
  await using probe = await element.evaluateHandle(watchPress, key);
  try {
    await element.focus();
    await waitForPaint(page, timeout);
    const initial = await probe.evaluate((p) => p.beforeKey());
    if (initial.clicked) {
      // A second activation could repeat the action. No key was sent, so
      // do not call a fixture hook which may be waiting for a key event.
      await setTimeout(settleMs);
      const destination = await sample(
        () => probe.evaluate((p) => p.destination()),
        (value) => value === "body" || value === "hidden",
      );
      return assessEarlyClick(destination);
    }
    if (initial.focus !== "trigger") return unknown("The control did not receive initial focus.");
    await page.keyboard.press(key);
    await settle(key);
    const { pressed, ...observed } = await sample(
      () => probe.evaluate((p) => p.afterPress()),
      (row) => row.pressed && (row.afterPress === "hidden" || row.afterPress === "body"),
    );
    if (!pressed) return unknown("The control did not receive the key press.");
    const trace: PressTrace = { key, ...observed };
    const activation = assessPress(trace);
    if (activation.outcome === "fail" || trace.popup === "multiple" || options.escape === false)
      return activation;
    if (!trace.popup)
      return options.returnTo
        ? unknown("No new popup was observed for the requested Escape return.")
        : activation;

    const escape = async () => {
      await page.keyboard.press("Escape");
      await settle("Escape");
      await using target =
        options.returnTo &&
        ((await options.returnTo.count()) === 1
          ? await options.returnTo.elementHandle({ timeout })
          : null);
      const { dismissedTooltip, ...outcome } = await sample(
        () => probe.evaluate((p, el) => p.afterEscape(el), target),
        (row) => !row.closed || !row.returned,
      );
      return { dismissedTooltip, outcome, missing: target === null };
    };
    let dismissal = await escape();
    if (dismissal.dismissedTooltip && dismissal.outcome.destination === "other") {
      trace.tooltipDismissed = true;
      dismissal = await escape();
    }
    trace.escape = dismissal.outcome;
    const result = assessPress(trace);
    return dismissal.missing && result.outcome !== "fail"
      ? unknown("Select one return control after Escape.")
      : result;
  } finally {
    await probe.evaluate((p) => p.stop()).catch(() => {});
  }
}
