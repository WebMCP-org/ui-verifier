import type { Page } from "playwright";

/** Let mount or focus effects reach the next paint. The story still has to
 * supply completion evidence, and the timeout also bounds suspended frames. */
export async function waitForPaint(page: Page, timeout: number) {
  const painted = await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
      ),
    undefined,
    { timeout },
  );
  await painted.dispose();
}

/** A guessed settling delay can turn a failed play function into a valid
 * observation. Wait for the expected story and require terminal success. */
export async function waitForStory(page: Page, storyId: string, timeout: number) {
  await page.waitForFunction((id) => window.__uiVerifier?.storyId === id, storyId, { timeout });
}

/** Only these locally chosen messages are safe to attach to a finding. */
export class StoryCompletionError extends Error {}

export async function confirmStory(page: Page, id: string, opening: boolean) {
  const stage = await page.evaluate(
    ({ id, opening }) => {
      const bridge = window.__uiVerifier;
      if (bridge?.storyId !== id) return;
      if (bridge.stage === "failed") return "failed";
      if (bridge.failedReporter === "a11y") return "a11y";
      if (bridge.failedReporter === "other") return "reporter";
      if (bridge.completed !== true) return;
      if (
        opening
          ? bridge.stage === "initial"
          : bridge.stage === "rendered" || bridge.stage === "played"
      )
        return bridge.stage;
    },
    { id, opening },
  );
  if (stage === "failed")
    throw new StoryCompletionError("Storybook could not complete the render or play function.");
  if (stage === "a11y")
    throw new StoryCompletionError(
      "Storybook's accessibility reporter failed. Check the Accessibility panel for this story.",
    );
  if (stage === "reporter")
    throw new StoryCompletionError(
      "A Storybook reporter failed. Inspect the story's test results.",
    );
  if (!stage)
    throw new StoryCompletionError(
      "Unconfirmed story completion. Check the addon, reporters and play function.",
    );
  return stage;
}
