import { checkActivation } from "./check-activation.mjs";
import { checkComponents } from "./check-components.mjs";
import { checkPanel } from "./check-panel.mjs";
import { checkSavedPage } from "./check-saved.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { serveStorybook } from "@mcp-b/ui-verifier/runner/preview-server";
import { reviewBuild, reviewStories, summarizeRendered } from "@mcp-b/ui-verifier/runner/review";
import { auditStorybook } from "@mcp-b/ui-verifier/docs";
import { checkRuntime, checkStartup } from "./check-runtime.mjs";
import { checkScorecard } from "./check-scorecard.mjs";
import { checkMatrix } from "./check-matrix.mjs";

/** The same warning at two widths should lead to one current, actionable story. */
async function checkNextStep(page, health, action, button) {
  const update = async (data) => {
    await page.route("**/health.json", (route) => route.fulfill({ json: data }), { times: 1 });
    await button("Refresh").press("Enter");
    await button("Refresh").waitFor();
  };
  const report = structuredClone(health);
  const issue = {
    id: "order--repaired",
    rule: "axe",
    check: "label-content-name-mismatch",
    status: "fail",
    experimental: true,
    summary: "Compare labels",
    contexts: [{ key: "hiddenText", count: 1 }],
  };
  report.verification.samples = [320, 1280].map((width) => ({
    kind: "shop",
    revision: report.revision,
    width,
    summary: { stories: 2 },
    issues: [issue, { ...issue, id: "order--original", rule: "FC01" }],
  }));
  await update(report);
  assert.match(await action.innerText(), /Check labels in 1 story/);
  await button("Review labels").press("Enter");
  assert.equal(await action.getByRole("link").count(), 1);
  assert.match(await action.innerText(), /inside an icon/);
  assert.match(await action.getByRole("link").getAttribute("href"), /order--repaired$/);
  assert.match(await action.innerText(), /320 px.*1,280 px/);
  assert.equal(await button("Hide details").getAttribute("aria-expanded"), "true");
  await update({ ...report, revision: "another-build" });
  assert.match(await action.innerText(), /out of date/);
  assert.equal(await action.getByRole("link").count(), 0);
  issue.status = "unknown";
  await update(report);
  assert.match(await action.innerText(), /closer look/);
  report.verification.problems.push("Could not load results.");
  issue.status = "fail";
  await update(report);
  assert.match(await action.innerText(), /could not finish/);
  await button("Show errors").press("Enter");
  assert.match(await action.innerText(), /Could not load results/);

  // A blocked story in the first scan must not bury the failure in the second.
  const run = {
    book: "shop",
    revision: health.revision,
    browser: "Chromium 123",
    width: 390,
    height: 800,
    theme: "light",
    selection: "all",
    key: "Enter",
    escape: "auto",
    settleMs: 250,
  };
  const blocked = {
    ...run,
    stories: [
      {
        id: "order--original",
        controls: 0,
        passed: 0,
        skipped: 0,
        issues: [{ outcome: "error", summary: "The preview could not render." }],
      },
    ],
  };
  const failed = {
    ...run,
    key: "Space",
    width: 1280,
    selection: "variants",
    stories: [
      {
        id: "order--repaired",
        controls: 3,
        passed: 1,
        skipped: 1,
        issues: [{ position: 2, outcome: "fail", summary: "Focus was lost." }],
      },
    ],
  };
  await update({ ...health, keyboard: [blocked, failed] });
  assert.match(await action.innerText(), /1 keyboard check failed/);
  await button("Review keyboard results").press("Enter");
  assert.match(await action.innerText(), /Variant sample/);
  assert.match(await action.innerText(), /2 of 3 controls checked/);
  assert.doesNotMatch(await action.innerText(), /outside the selected position/);
  const first = action.locator("summary").first();
  assert.match(await first.innerText(), /Focus was lost/);
  await first.press("Enter");
  assert.match(
    await action.locator("pre").first().innerText(),
    /--story order--repaired --control 2 --width 1280 --height 800 --theme light --key Space/,
  );
  assert.match(await action.getByRole("link").first().getAttribute("href"), /order--repaired$/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await update({ ...health, keyboard: [{ unavailable: "older" }] });
  assert.equal(await action.locator("pre").count(), 0);
}

const directory = process.argv[2];
const native = process.argv[3] === "native";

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
    if (native) {
      await checkStartup(browser);
      await checkComponents(browser);
      await checkActivation(browser, directory);
      await checkRuntime(page);
    }
    const json = async (path) => (await page.request.get(server.base + path)).json();
    const health = await json("/health.json");
    if (native) await checkSavedPage(browser, health);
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
      const action = panel.locator(".health-next");
      const reports = panel.getByText("All reports", { exact: true });
      await action.waitFor();
      assert.equal(await button("Overview").count(), 0);
      assert.match(
        await action.innerText(),
        native ? /Fix the HTML examples/ : /Compare one story pair/,
      );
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
      assert.equal(
        (await action.boundingBox()).y < (await plot.boundingBox()).y,
        native,
        "Only a failure should displace the host's landing chart",
      );
      await reports.press("Enter");
      await button("Overview").waitFor();
      assert.equal(await plot.count(), 1, "The host chart stays mounted once outside the tabs");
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
      for (const name of ["Overview", "Styles", "Reuse", "Test results", "Stories"]) {
        await button(name).press("Enter");
        assert.equal(await button(name).getAttribute("aria-pressed"), "true");
        if (name === "Test results") {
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
            // A file without a single owning story still has a source link.
            const onlyLink = rows.getByRole("link");
            assert.equal(await onlyLink.count(), 1);
            assert.match(await onlyLink.getAttribute("href"), /\/checkout\.html#L13$/);
          }
        }
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          name + " overflows at 320px",
        );
      }
      if (!native) {
        assert.match(await panel.innerText(), /No story scans yet/);
        assert.match(await panel.innerText(), /recognized all 7 calibration cases/);
        assert.equal(health.calibration.status, "Complete");
        assert.equal(health.calibration.pairs.length, 3);
        assert.equal(health.comparison.summary.unresolved, 1);
        assert.ok(!JSON.stringify(health.calibration).includes("input[type="));
        await button("Test results").press("Enter");
        await button("Calibration").press("Enter");
        await button("Paired changes").press("Enter");
        const pair = panel.locator(".health-rows details").filter({ hasText: "Both caught" });
        await pair.locator("summary").press("Enter");
        assert.match(await pair.innerText(), /Identical readings.*other defect surfaced/);
        assert.equal(await pair.locator('a[href$="order--repaired"]').count(), 1);
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
        await button("Reuse").press("Enter");
        await button("Journeys").press("Enter");
        const toggle = button("390×844 opening image");
        await toggle.press("Enter");
        assert.equal(await toggle.getAttribute("aria-pressed"), "false");
        const example = panel.locator(".health-rows details").first();
        await example.locator("summary").press("Enter");
        assert.equal(await example.locator('a[href*="?path=/story/"]').count(), 2);
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
        await button("Stories").press("Enter");
      }
      const component = native ? "order-quantity" : "Cart from ./Cart";
      const example = panel.locator(".health-rows summary").first();
      await panel.getByRole("searchbox").fill(component);
      await example.press("Enter");
      assert.ok((await panel.locator(".health-rows").innerText()).includes(component));
      await example.press("Enter");
      await panel.getByRole("searchbox").fill("repaired");
      await panel.locator(".health-rows summary").first().click();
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
      await panel.getByRole("img", { name: "1 of 2 order stories have direct checks" }).waitFor();
      await button("Overview").click();
      assert.equal(await bin.getAttribute("value"), "0");
      assert.equal(await coverage.getByRole("meter").getAttribute("value"), "1");
      await page.unroute("**/health.json");
      await reports.press("Enter");
      await button("Overview").waitFor({ state: "detached" });
      if (!native) await checkNextStep(page, health, action, button);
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
