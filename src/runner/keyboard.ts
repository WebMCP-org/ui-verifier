import type { Page } from "playwright";
import { verifyMountedStory } from "./preview-server.ts";

export { checkPressFocus, type PressOptions } from "./press.ts";
export { scanFocus, type FocusOptions } from "./focus.ts";

/** Allow redirecting sentinels two frames to hand off focus. An inaccessible
 * frame or the browser's own UI cannot provide evidence about its inner target. */
export async function focusDestination(page: Page) {
  return page.evaluate(async () => {
    const current = () => {
      let el = document.activeElement;
      if (!el || el === document.body || !document.hasFocus()) return "outside";
      while (el.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      for (let node: Element | null = el; node;) {
        if (node.matches('[aria-hidden="true" i],[hidden],[inert]')) return "hidden";
        const root = node.getRootNode();
        node =
          node.assignedSlot ??
          node.parentElement ??
          (root instanceof ShadowRoot ? root.host : null);
      }
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return "invisible";
      return el.getAttribute("role") ?? el.tagName.toLowerCase();
    };
    const until = performance.now() + 1000;
    do {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      if (!["hidden", "invisible"].includes(current())) break;
    } while (performance.now() < until);
    return current();
  });
}

export interface KeyboardProbe {
  storyId: string;
  /** Omit to verify a destination already reached by the host. */
  key?: string;
  settleMs?: number;
  timeout?: number;
}

/** Send genuine input to an already mounted addon story. A focusin event in
 * a hidden subtree is evidence of a transition. AX06 checks the destination. */
export async function observeKeyboard(
  page: Page,
  { storyId, key, settleMs = 500, timeout = 15000 }: KeyboardProbe,
) {
  const listener = await page.evaluateHandle((id) => {
    const mounted = window.__uiVerifier;
    if (mounted?.storyId !== id)
      throw new Error("Wait for the requested story before sending input.");
    let hiddenTransitions = 0;
    const record = (event: FocusEvent) => {
      if (
        event
          .composedPath()
          .some(
            (node) =>
              node instanceof Element && node.matches('[aria-hidden="true" i],[hidden],[inert]'),
          )
      )
        hiddenTransitions++;
    };
    const expanded = () => document.querySelectorAll('[aria-expanded="true"]').length;
    const before = { expanded: expanded() };
    document.addEventListener("focusin", record, true);
    return {
      snapshot: () => ({
        before,
        hiddenTransitions,
        expanded: expanded(),
        revision: mounted.inputRevision,
      }),
      stop: () => document.removeEventListener("focusin", record, true),
    };
  }, storyId);
  try {
    if (key) {
      await page.keyboard.press(key);
      await page.evaluate((ms) => new Promise((resolve) => setTimeout(resolve, ms)), settleMs);
    }
    const { revision, ...observed } = await listener.evaluate((probe) => probe.snapshot());
    const run = await verifyMountedStory(page, storyId, timeout);
    const focus = run.findings.find((f) => f.ruleId === "AX06");
    if (!focus)
      throw new Error(
        "No AX06 evidence. " + (run.findings[0]?.reason ?? "Check the preview and policy."),
      );
    if (run.inputRevision !== revision)
      throw new Error("The story changed during the keyboard check.");
    return {
      storyId,
      key,
      ...observed,
      stage: run.environment.stage,
      policyRevision: run.policyRevision,
      inputRevision: run.inputRevision,
      focus,
    };
  } finally {
    await listener.evaluate((probe) => probe.stop()).catch(() => {});
    await listener.dispose();
  }
}
