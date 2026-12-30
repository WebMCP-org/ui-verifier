import type { Browser, ConsoleMessage } from "playwright";

export const workerHint =
  "The runner blocked service worker registration. If this story relies on a worker, use a compatible browser runner or a local fixture.";

// Playwright emits this warning from its injected script only when a
// registration is attempted. Keep no application logs, worker URLs or stacks.
export function blockedWorker(message: ConsoleMessage) {
  return (
    message.type() === "warning" &&
    !message.location().url &&
    message.text() === "Service Worker registration blocked by Playwright"
  );
}

// Playwright's worker-blocking script can raise an exception before an
// opaque iframe runs any application code. Compare against a frame with
// no scripts rather than guessing from a localized error message.
export async function bootstrapStacks(browser: Browser, url: URL, timeout: number) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const stacks = new Set<string>();
  try {
    page.on("pageerror", (error) => {
      if (error.name === "SecurityError" && error.stack?.includes("\n")) stacks.add(error.stack);
    });
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><iframe sandbox="allow-scripts" srcdoc="<p>Preview</p>"></iframe>',
      }),
    );
    await page.goto(url.href, { timeout });
    return stacks;
  } finally {
    await page.close();
  }
}

export function isBootstrapError(error: Error, stacks: ReadonlySet<string>) {
  return error.name === "SecurityError" && !!error.stack && stacks.has(error.stack);
}
