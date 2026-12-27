import { createHash } from "node:crypto";
import type { Page } from "playwright";

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export async function viewportDigest(page: Page, timeout?: number) {
  return digest(
    await page.screenshot({ animations: "disabled", caret: "hide", scale: "css", timeout }),
  );
}

/** Include portals outside the Storybook root. Never store page text. */
export async function treeDigest(page: Page, timeout?: number) {
  return digest(await page.locator("body").ariaSnapshot({ timeout }));
}
