import { chromium, firefox, webkit, type Browser, type LaunchOptions } from "playwright";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";

export const browsers = { chromium, firefox, webkit };
export type Engine = keyof typeof browsers;

/** Keep browser process preferences and cleanup consistent across preview runners. */
export async function withBrowser<T>(
  name: Engine,
  launch: LaunchOptions | undefined,
  run: (browser: Browser) => Promise<T>,
): Promise<T> {
  if (!Object.hasOwn(browsers, name)) throw new Error("Unknown browser " + name);
  // A separate profile still reads macOS's shared Firefox app data.
  // Isolate the test home too. https://github.com/microsoft/playwright/issues/42768
  const home =
    name === "firefox" && process.platform === "darwin"
      ? mkdtempSync(resolve(tmpdir(), "verifier-firefox-"))
      : undefined;
  try {
    // Create the standard directories up front. macOS gives folders it creates
    // on first use a deny-delete ACL, which prevents temporary home cleanup.
    if (home)
      for (const path of ["Library/Application Support", "Documents", "Downloads"])
        mkdirSync(resolve(home, path), { recursive: true });
    const browser = await browsers[name].launch(
      home
        ? { ...launch, env: { ...(launch?.env ?? process.env), CFFIXED_USER_HOME: home } }
        : launch,
    );
    try {
      return await run(browser);
    } finally {
      await browser.close();
    }
  } finally {
    if (home) rmSync(home, { recursive: true, force: true, maxRetries: 6 });
  }
}
