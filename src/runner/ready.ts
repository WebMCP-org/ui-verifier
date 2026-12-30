import type { Page } from "playwright";

/** A guessed settling delay can turn a failed play function into a valid
 * observation. Wait for the expected story and require terminal success. */
export async function waitForStory(page: Page, storyId: string, timeout: number) {
  await page.waitForFunction((id) => window.__uiVerifier?.storyId === id, storyId, { timeout });
}

export async function confirmStory(page: Page, id: string, opening: boolean) {
  const stage = await page.evaluate(
    ({ id, opening }) => {
      const bridge = window.__uiVerifier;
      if (bridge?.storyId !== id || !bridge.completed) return;
      if (
        opening
          ? bridge.stage === "initial"
          : bridge.stage === "rendered" || bridge.stage === "played"
      )
        return bridge.stage;
    },
    { id, opening },
  );
  if (!stage)
    throw new Error("Unconfirmed story completion. Check the addon, reporters and play function.");
  return stage;
}
