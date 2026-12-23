import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  serveStorybook,
  reviewStories,
  summarizeRendered,
  runBrowserMatrix,
  scoreSample,
  scanStories,
} from "@mcp-b/ui-verifier/storybook/testing";

const server = await serveStorybook(process.argv[2]);
try {
  const frames = await reviewStories({ url: server.base, settleMs: 0 });
  const rendered = summarizeRendered(frames);
  assert.deepEqual(rendered.skipped, []);
  assert.equal(rendered.checked, 2);
  assert.equal(
    frames.every((frame) => frame.observation.roots >= (process.env.RENDERER === "native" ? 2 : 1)),
    true,
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const json = async (path) => (await page.request.get(server.base + path)).json();
    const health = await json("/health.json");
    assert.deepEqual(
      health.inventory.stories.map((s) => s.id),
      ["order--original", "order--repaired"],
    );
    assert.deepEqual(
      health.styles.tokens.filter((t) => t.reachable).map((t) => t.name),
      ["--orders-text"],
    );
    assert.equal(health.styles.files[0].custom[0].name, "--step");
    const docs = Object.values((await json("/index.json")).entries).find(
      (item) => item.type === "docs" && item.title === "Health",
    );
    assert.ok(docs);
    await page.goto(server.base + "/iframe.html?viewMode=docs&id=" + docs.id);
    const panel = page.locator(".system-health");
    const button = (name) => panel.getByRole("button", { name, exact: true });
    try {
      await button("Overview").waitFor();
      for (const name of ["Overview", "Tokens", "Reuse", "Verification", "Stories"]) {
        await button(name).press("Enter");
        assert.equal(await button(name).getAttribute("aria-pressed"), "true");
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          name + " overflows at 320px",
        );
      }
      await panel.getByRole("searchbox").fill("repaired");
      await panel.locator("summary").first().click();
      assert.equal(await panel.getByRole("link", { name: /Repaired/ }).count(), 1);
      assert.equal(await panel.getByRole("link", { name: /Original/ }).count(), 0);
      await button("Refresh").click();
      await button("Refresh").waitFor();
    } catch (error) {
      console.error(errors, (await page.locator("body").innerText()).slice(0, 1000));
      throw error;
    }
    assert.deepEqual(errors, []);
    console.log(
      "Packed dashboard reads the Orders inventory and supports all five views at 320px.",
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}

// The same library can drive bespoke behavior in a project with one book.
const directory = process.argv[2];
const { report, exitCode } = await runBrowserMatrix({
  books: { shop: { directory } },
  engines: ["chromium"],
  suites: {
    reset: async ({ open, check, page }) => {
      await open("shop", "order--repaired");
      await page.getByRole("button", { name: "Increase" }).click();
      const submitted = () =>
        page.locator("form").evaluate((el) => new FormData(el).get("quantity"));
      check("Increment", await submitted(), "1");
      await page.locator("form").evaluate((el) => el.reset());
      check("Reset", await submitted(), "0");
    },
    incomplete: async () => {},
    mismatch: async ({ check }) => check("Intentional difference", 1, 0),
    broken: async () => {
      throw new Error("Intentional interruption");
    },
  },
});
assert.deepEqual(
  report.results.map((r) => r.outcome),
  ["pass", "pass", "unknown", "fail", "error"],
);
assert.equal(exitCode, 3);
assert.equal(report.results[0].storyId, "order--repaired");
assert.ok(report.revisions.shop);
const scan = await scanStories(directory, { width: 480, height: 700, theme: "light" });
const entries = JSON.parse(readFileSync(directory + "/index.json", "utf8")).entries;
const sample = scoreSample(scan, entries, {
  kind: "shop",
  width: 480,
  height: 700,
  theme: "light",
  revision: report.revisions.shop,
  capturedAt: new Date().toISOString(),
});
assert.equal(sample.summary.stories, 2);
assert.equal(sample.summary.failed, 1);
console.log("Packed browser matrix and scorecard preserve passes, failures, gaps and errors.");
