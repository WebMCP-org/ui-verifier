import assert from "node:assert/strict";
import { runBrowserMatrix } from "@mcp-b/ui-verifier/runner/matrix";

// Hold pointer capture in one page while a second page clicks elsewhere.
// Separate contexts in one headless Firefox process can share that capture.
const captured = Promise.withResolvers();
const clicked = Promise.withResolvers();
const timeout = AbortSignal.timeout(25000);
async function waitFor(signal) {
  timeout.throwIfAborted();
  await Promise.race([
    signal.promise,
    new Promise((_, reject) => {
      timeout.addEventListener("abort", () => reject(timeout.reason), { once: true });
    }),
  ]);
}

const { report, exitCode } = await runBrowserMatrix({
  books: { shop: { directory: "." } },
  engines: ["firefox"],
  concurrency: 2,
  suites: {
    drag: async ({ page, check }) => {
      await page.setContent('<button style="width:80px;height:40px">Drag</button>');
      await page.locator("button").evaluate((button) => {
        button.onpointerdown = (event) => button.setPointerCapture(event.pointerId);
        button.onpointerup = (event) => {
          button.textContent = String(event.clientX);
        };
      });
      await page.mouse.move(40, 20);
      await page.mouse.down();
      await page.mouse.move(120, 20);
      captured.resolve();
      await waitFor(clicked);
      await page.mouse.move(160, 20);
      await page.mouse.up();
      check(
        "Only the drag can release its capture",
        await page.locator("button").textContent(),
        "160",
      );
    },
    click: async ({ page, check }) => {
      await page.setContent(
        '<button style="position:absolute;left:280px;top:0;width:80px;height:40px">Click</button>',
      );
      await page.locator("button").evaluate((button) => {
        button.onclick = () => {
          button.textContent = "Done";
        };
      });
      await waitFor(captured);
      await page.mouse.click(320, 20);
      clicked.resolve();
      check(
        "The other page receives its click",
        await page.locator("button").textContent(),
        "Done",
      );
    },
  },
});
assert.equal(exitCode, 0, JSON.stringify(report.results));
console.log("Concurrent Firefox suites receive independent pointer events.");
