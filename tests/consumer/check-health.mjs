import { checkPanel } from "./check-panel.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { serveStorybook } from "@mcp-b/ui-verifier/runner/preview-server";
import { reviewBuild, reviewStories, summarizeRendered } from "@mcp-b/ui-verifier/runner/review";
import { auditStorybook } from "@mcp-b/ui-verifier/docs";
import { checkRuntime, checkStartup } from "./check-runtime.mjs";
import { checkScorecard } from "./check-scorecard.mjs";
import { checkMatrix } from "./check-matrix.mjs";

const directory = process.argv[2];
const native = process.argv[3] === "native";
// The plain-page checks have no renderer-specific inputs.
if (native) await checkStartup();
const inventory = auditStorybook(directory, { stories: "all" });
assert.deepEqual(inventory.failures, []);
assert.equal(inventory.stories.length, 2);
assert.equal(inventory.docs.length, 1);
console.log("Story index, component services and dashboard docs agree in the packed consumer.");
const server = await serveStorybook(directory);
try {
  const frames = await reviewStories({ url: server.base, settleMs: 0 });
  const rendered = summarizeRendered(frames);
  assert.deepEqual(rendered.skipped, []);
  assert.equal(rendered.checked, 2);
  assert.equal(
    frames.every((frame) => frame.observation.roots >= (native ? 2 : 1)),
    true,
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    if (native) await checkRuntime(page);
    const json = async (path) => (await page.request.get(server.base + path)).json();
    const health = await json("/health.json");
    const measured = await reviewBuild(directory, {
      settleMs: 0,
      viewport: { width: 320, height: 740 },
    });
    assert.equal(measured.revision, health.revision);
    assert.equal(measured.engine, "chromium");
    assert.deepEqual(measured.errors, []);
    assert.equal(measured.checked, 2);
    assert.deepEqual(measured.skipped, []);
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
      const stories = health.inventory.stories;
      const count = stories.filter((s) => s.assertion).length;
      const plot = panel.getByRole("img", {
        name: count + " of " + stories.length + " order stories have direct checks",
      });
      assert.equal(
        (await plot.boundingBox()).width,
        160,
        "Dashboard icons must not shrink host SVGs",
      );
      const distribution = panel.getByRole("list", { name: "Stylesheets by local property count" });
      const bin = distribution.getByRole("meter", { name: "1–3" });
      assert.equal(await bin.getAttribute("value"), "1");
      assert.equal(await bin.getAttribute("max"), String(health.styles.files.length));
      const coverage = panel.getByRole("list", { name: "Stories with play functions by group" });
      assert.equal(
        await coverage.getByRole("meter").getAttribute("value"),
        String(stories.filter((s) => s.play).length),
      );
      assert.equal(await coverage.getByRole("meter").getAttribute("max"), String(stories.length));
      assert.equal(
        await panel.locator(".health-bars").count(),
        0,
        "A custom chart replaces the defaults",
      );
      for (const name of ["Overview", "Tokens", "Reuse", "Verification", "Stories"]) {
        await button(name).press("Enter");
        assert.equal(await button(name).getAttribute("aria-pressed"), "true");
        if (name === "Verification") {
          assert.equal(await button("Markup").count(), native ? 1 : 0);
          if (native) {
            await button("Markup").press("Enter");
            assert.deepEqual(health.markup.coverage, { complete: 1, partial: 0, skipped: 0 });
            const rows = panel.locator(".health-rows details");
            assert.equal(await rows.count(), 2);
            await panel.getByRole("searchbox").fill("hlp");
            await rows.locator("summary").press("Enter");
            assert.match(await rows.innerText(), /Try help\./);
            assert.equal(await rows.locator(".health-path").innerText(), "checkout.html:13");
            assert.equal(await rows.getByRole("link").count(), 0);
          }
        }
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          name + " overflows at 320px",
        );
      }
      await panel.getByRole("searchbox").fill("repaired");
      await panel.locator("summary").first().click();
      assert.equal(await panel.getByRole("link", { name: /Repaired/ }).count(), 1);
      assert.equal(await panel.getByRole("link", { name: /Original/ }).count(), 0);
      // Simulate a partial rebuild between reading and exporting the page.
      const partial = structuredClone(health);
      if (partial.markup) delete partial.markup.coverage;
      else delete partial.styles.files;
      await page.route("**/health.json", (route) => route.fulfill({ json: partial }));
      await button("Refresh").click();
      await panel
        .getByRole("alert")
        .filter({ hasText: /last successful refresh/ })
        .waitFor();
      assert.equal(await panel.getByRole("link", { name: /Repaired/ }).count(), 1);
      const downloadReport = async () => {
        const [file] = await Promise.all([
          page.waitForEvent("download"),
          panel.getByRole("link", { name: "JSON" }).click(),
        ]);
        assert.equal(file.suggestedFilename(), "design-health.json");
        return JSON.parse(readFileSync(await file.path(), "utf8"));
      };
      assert.deepEqual(await downloadReport(), health);
      await page.unroute("**/health.json");
      const next = structuredClone(health);
      next.revision = "new-source";
      next.inventory.stories[0].play = true;
      next.inventory.stories[0].assertion = true;
      next.styles.files = [];
      await page.route("**/health.json", (route) => route.fulfill({ json: next }));
      await button("Refresh").click();
      await button("Refresh").waitFor();
      assert.equal(await panel.getByRole("alert").count(), 0);
      assert.deepEqual(await downloadReport(), next);
      await button("Overview").click();
      await panel.getByRole("img", { name: "1 of 2 order stories have direct checks" }).waitFor();
      assert.equal(await bin.getAttribute("value"), "0");
      assert.equal(await coverage.getByRole("meter").getAttribute("value"), "1");
      await page.unroute("**/health.json");
    } catch (error) {
      console.error(errors, (await page.locator("body").innerText()).slice(0, 1000));
      throw error;
    }
    assert.deepEqual(errors, []);
    console.log(
      "Packed dashboard reads the Orders inventory and supports all five views at 320px.",
    );
    await checkScorecard(page, directory, native, health.revision);
    if (native) await checkPanel(page, server.base);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
await checkMatrix(directory, native);
