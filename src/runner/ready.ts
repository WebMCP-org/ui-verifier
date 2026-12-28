import type { Page } from "playwright";

/** A guessed settling delay can turn a failed play function into a valid
 * observation. Wait for the expected story and require terminal success. */
export async function waitForStory(page: Page, storyId: string, timeout: number) {
  await page.waitForFunction((id) => window.__uiVerifier?.storyId === id, storyId, { timeout });
}

export async function confirmStory(page: Page, id: string, opening: boolean) {
  const ok = await page.evaluate(
    ({ id, opening }) => {
      const bridge = window.__uiVerifier;
      return (
        bridge?.storyId === id &&
        bridge.completed &&
        (opening
          ? bridge.stage === "initial"
          : bridge.stage === "rendered" || bridge.stage === "played")
      );
    },
    { id, opening },
  );
  if (!ok)
    throw new Error("Unconfirmed story completion. Check the addon, reporters and play function.");
}
