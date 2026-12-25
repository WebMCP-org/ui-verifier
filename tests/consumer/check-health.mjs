import { pathToFileURL } from "node:url";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { storyWidth } from "@mcp-b/ui-verifier/storybook/workbench";
import { checkReachability } from "@mcp-b/ui-verifier/browser/controls";
import { serveStorybook } from "@mcp-b/ui-verifier/runner/preview-server";
import { serveAssets, changedPixels, measureAssets } from "@mcp-b/ui-verifier/runner/delivery";
import { checkStyleSupport } from "@mcp-b/ui-verifier/runner/css-support";
import { reviewBuild, reviewStories, summarizeRendered } from "@mcp-b/ui-verifier/runner/review";
import { runBrowserMatrix } from "@mcp-b/ui-verifier/runner/matrix";
import { readEvidence } from "@mcp-b/ui-verifier/health/evidence";
import { runScorecard } from "@mcp-b/ui-verifier/runner/scorecard";
import { observeKeyboard, focusDestination } from "@mcp-b/ui-verifier/runner/keyboard";
import { scoreSample } from "@mcp-b/ui-verifier/runner/score";
import { scanStories } from "@mcp-b/ui-verifier/runner/stories";

import { auditStorybook } from "@mcp-b/ui-verifier/docs";

// A painted story can still throw. A failure before paint uses Storybook's
// error display rather than a rejected navigation or an uncaught exception.
if (process.argv[3] === "native") {
  const fixture = mkdtempSync(join(tmpdir(), "orders-startup-"));
  try {
    const ids = ["receipt", "checkout", "saved", "empty-frame", "script-frame"];
    const entries = Object.fromEntries(ids.map((id) => [id, { type: "story", id }]));
    writeFileSync(join(fixture, "index.json"), JSON.stringify({ entries }));
    writeFileSync(
      join(fixture, "iframe.html"),
      `<!doctype html>
      <div id="storybook-root"><p>Saved</p></div>
      <script>
        const id = new URL(location.href).searchParams.get("id");
        if (id === "saved") {
          const expires = new Date(Date.now() + 3600000);
          document.querySelector("#storybook-root p").textContent = expires.toLocaleDateString();
        }
        if (id === "receipt") {
          reportError(new Error("Receipt failed"));
          reportError(new Error("Receipt failed"));
        }
        if (id.endsWith("-frame")) {
          const root = document.querySelector("#storybook-root");
          root.replaceChildren();
          const frame = document.createElement("iframe");
          frame.sandbox = "allow-scripts";
          frame.onload = () => root.append(document.createElement("p"));
          // The same forbidden property read can come from the driver and
          // from the page. Only the latter belongs to the example.
          frame.srcdoc = id === "empty-frame" ? "<p>Preview</p>" : "<script>void navigator.serviceWorker</" + "script>";
          document.body.append(frame);
        }
        if (id === "checkout") {
          document.body.className = "sb-show-errordisplay";
          document.body.innerHTML = '<div class="sb-errordisplay"><h1 id="error-message">Missing order</h1></div>';
        }
      </script>`,
    );
    const preview = await serveStorybook(fixture);
    try {
      let expires;
      const reports = await reviewStories({
        url: preview.base,
        engine: "chromium",
        localOnly: true,
        fixedTime: new Date("2026-01-31T23:30:00Z"),
        context: { locale: "en-GB", timezoneId: "UTC" },
        async onRendered(page, id) {
          if (id === "saved") expires = await page.locator("#storybook-root p").innerText();
        },
        settleMs: 0,
      });
      assert.equal(expires, "01/02/2026");
      assert.deepEqual(
        reports.map((r) => r.id),
        ids,
      );
      const summary = summarizeRendered(reports);
      assert.equal(summary.checked, 4);
      assert.deepEqual(summary.skipped, [{ id: "checkout", reason: "Error: Missing order" }]);
      const pageErrors = summary.errors.filter((e) => e.source === "page");
      assert.deepEqual(
        pageErrors.map((e) => e.id),
        ["receipt", "script-frame"],
      );
      assert.equal(pageErrors[0].message, "Receipt failed");
      assert.match(pageErrors[1].message, /serviceWorker/i);
    } finally {
      await preview.close();
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}
const inventory = auditStorybook(process.argv[2], { stories: "all" });
assert.deepEqual(inventory.failures, []);
assert.equal(inventory.stories.length, 2);
assert.equal(inventory.docs.length, 1);
console.log("Story index, component services and dashboard docs agree in the packed consumer.");
const server = await serveStorybook(process.argv[2]);
try {
  const frames = await reviewStories({ url: server.base, settleMs: 0 });
  const rendered = summarizeRendered(frames);
  assert.deepEqual(rendered.skipped, []);
  assert.equal(rendered.checked, 2);
  assert.equal(
    frames.every((frame) => frame.observation.roots >= (process.argv[3] === "native" ? 2 : 1)),
    true,
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    // Recreate the centered renderer wrapper in a parent narrower than
    // the viewport. The concrete host geometry is the public contract.
    await page.setContent(`<style>
      body { margin:0; display:flex; inline-size:280px; }
      #storybook-root { box-sizing:border-box; padding:16px; }
    </style><body class="sb-main-centered"><div id="storybook-root"><div>
      <form data-story-frame style="inline-size:${storyWidth("21rem")}"></form>
    </div></div></body>`);
    await page.addStyleTag({
      content: readFileSync(
        new URL(import.meta.resolve("@mcp-b/ui-verifier/storybook/canvas.css")),
        "utf8",
      ),
    });
    const example = page.locator("[data-story-frame]");
    assert.equal(await example.evaluate((el) => el.offsetWidth), 248);
    await page.setViewportSize({ width: 760, height: 740 });
    await page.evaluate(() => (document.body.style.inlineSize = "760px"));
    assert.equal(await example.evaluate((el) => el.offsetWidth), 336);
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto("about:blank");
    const css = await checkStyleSupport(page, [
      {
        path: "orders.css",
        owner: "orders",
        text: ".order{--space:2px;margin:-var(--space)}\n.order{margin:0;margin:-var(--space)}",
      },
      {
        path: "element.ts",
        owner: "orders",
        text: "const style = css`\n:host{margin:calc(-1 * var(--space))}`;",
      },
    ]);
    assert.equal(css.checked, 4);
    assert.deepEqual(
      css.rejected.map(({ line, alternative }) => [line, alternative]),
      [
        [1, false],
        [2, true],
      ],
    );
    // A plain production route must work without a Storybook runtime.
    const style = { path: "/theme.css", body: "@layer orders { body { background: white } }" };
    await assert.rejects(serveAssets([style, { ...style, body: "" }]), /Conflicting/);
    const assets = await serveAssets([
      style,
      { path: "/app.js", body: 'document.body.textContent = "Order 1042";' },
      {
        path: "/order.html",
        body: '<!doctype html><link rel="stylesheet" href="/theme.css?v=1"><body><script src="/app.js"></script>',
      },
      { path: "/blank.html", body: "<!doctype html>" },
    ]);
    try {
      const visit = async () => {
        const start = assets.requests.length;
        await page.goto(assets.base + "/order.html");
        await page.getByText("Order 1042").waitFor();
        return measureAssets(page, assets.requests, start);
      };
      const cold = await visit();
      assert.deepEqual(cold.layers, ["orders"]);
      assert.deepEqual(cold.cssNames, ["/theme.css"]);
      assert.ok(cold.js > 0 && cold.css > 0);
      await page.goto(assets.base + "/blank.html");
      const warm = await visit();
      assert.deepEqual([warm.js, warm.css, warm.cached], [0, 0, 2]);
      const crop = (width, height) => page.screenshot({ clip: { x: 0, y: 0, width, height } });
      const white = await crop(1, 2);
      await assert.rejects(changedPixels(page, white, await crop(2, 1)), /dimensions/);
      await page.evaluate(() => {
        document.body.style.background = "black";
      });
      assert.equal(await changedPixels(page, white, await crop(1, 2)), 2);
      console.log(
        "Packed delivery checks distinguish cache hits, changed pixels and resized screenshots.",
      );
    } finally {
      await assets.close();
    }
    const json = async (path) => (await page.request.get(server.base + path)).json();
    const health = await json("/health.json");
    const measured = await reviewBuild(process.argv[2], {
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
      for (const name of ["Overview", "Tokens", "Reuse", "Verification", "Stories"]) {
        await button(name).press("Enter");
        assert.equal(await button(name).getAttribute("aria-pressed"), "true");
        if (name === "Verification") {
          const native = process.argv[3] === "native";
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
      const next = { ...health, revision: "new-source" };
      await page.route("**/health.json", (route) => route.fulfill({ json: next }));
      await button("Refresh").click();
      await button("Refresh").waitFor();
      assert.equal(await panel.getByRole("alert").count(), 0);
      assert.deepEqual(await downloadReport(), next);
      await page.unroute("**/health.json");
    } catch (error) {
      console.error(errors, (await page.locator("body").innerText()).slice(0, 1000));
      throw error;
    }
    assert.deepEqual(errors, []);
    console.log(
      "Packed dashboard reads the Orders inventory and supports all five views at 320px.",
    );
    const folder = process.argv[2] + "-review";
    const options = {
      folder,
      books: { shop: { directory: process.argv[2], label: "Orders" } },
      scenarios: {
        phone: { width: 320, height: 740, theme: "light" },
        laptop: { width: 1280, height: 800, theme: "light" },
      },
      note: "</script><p>See the sample</p>",
    };
    const scored = await runScorecard(options);
    assert.equal(scored.exitCode, 1);
    const evidence = readEvidence(folder, {
      books: ["shop"],
      plan: { engines: {}, suites: {} },
      revision: health.revision,
    });
    assert.deepEqual(evidence.problems, []);
    assert.equal(evidence.samples.length, 2);
    assert.deepEqual(evidence.samples[0].summary.rules, scored.samples[0].summary.rules);
    const issues = evidence.samples.flatMap((s) => s.issues);
    assert.ok(issues.length > 0);
    assert.ok(issues.every((issue) => !("witness" in issue)));
    assert.deepEqual(
      scored.samples.map((s) => s.summary.failed),
      [1, 1],
    );
    assert.deepEqual(
      scored.samples.map((s) => s.revision),
      [health.revision, health.revision],
    );
    const rebuilt = await runScorecard({ ...options, read: true });
    assert.deepEqual(JSON.parse(JSON.stringify(scored)), JSON.parse(JSON.stringify(rebuilt)));
    await page.goto(pathToFileURL(folder + "/current-scorecard.html").href);
    assert.equal(await page.locator("#note").textContent(), options.note);
    assert.match(
      await page.locator("#overview").textContent(),
      /2 stories across 1 library · 4 browser runs/,
    );
    assert.match(await page.locator("#compact").innerText(), /Orders · 320 × 740 · light/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.locator("#sample").selectOption({ index: 1 });
    await page.getByRole("searchbox").fill("FC01");
    // The native fixture supplies a model and a browser witness for the same rule.
    const details = page.locator("#results details");
    const methods = process.argv[3] === "native" ? ["browser", "model"] : ["browser"];
    assert.equal(await details.count(), methods.length);
    for (const item of await details.all()) await item.locator("summary").click();
    const evidenceText = await page.locator("#results").innerText();
    for (const method of methods) assert.ok(evidenceText.includes("FC01 · " + method), method);
    assert.match(evidenceText, /--story order--original/);
    assert.deepEqual(errors, []);
    const sampleFile = folder + "/" + scored.samples[0].name;
    const other = JSON.parse(readFileSync(sampleFile, "utf8"));
    writeFileSync(sampleFile, JSON.stringify({ ...other, captureId: "another-run" }));
    await assert.rejects(runScorecard({ ...options, read: true }), /single complete capture/);
    console.log(
      "Packed scorecard works offline, retains the broken sample and rejects mixed captures.",
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}

// The same library can drive bespoke behavior in a project with one book.
const directory = process.argv[2];
// Neither suite can finish opening the shared preview until both are
// running. A serial implementation fails here rather than silently passing.
const origins = new Set();
const opened = Promise.withResolvers();
let arrivals = 0;
async function meet(page) {
  origins.add(new URL(page.url()).origin);
  if (++arrivals === 2) opened.resolve();
  const timeout = setTimeout(() => opened.reject(new Error("Expected concurrent suites")), 25000);
  try {
    await opened.promise;
  } finally {
    clearTimeout(timeout);
  }
}
const { report, exitCode } = await runBrowserMatrix({
  books: { shop: { directory } },
  engines: ["chromium"],
  concurrency: 2,
  review(suite, rows) {
    assert.ok(rows.every((row) => row.suite === suite));
  },
  suites: {
    reset: async ({ open, check, page }) => {
      await open("shop", "order--repaired");
      await meet(page);
      const increase = page.getByRole("button", { name: "Increase" });
      assert.equal((await increase.evaluate(checkReachability)).outcome, "pass");
      await increase.evaluate((el) => {
        const cover = el.ownerDocument.createElement("div");
        cover.id = "sheet";
        cover.style.cssText = "position:fixed;inset:0;z-index:9999";
        document.body.append(cover);
      });
      assert.equal((await increase.evaluate(checkReachability)).outcome, "fail");
      await page.locator("#sheet").evaluate((sheet) => sheet.remove());
      await increase.focus();
      check("Control in an open root", await focusDestination(page), "button");
      const probe = await observeKeyboard(page, {
        storyId: "order--repaired",
        key: "Shift+Tab",
        settleMs: 50,
      });
      check("Focus landed outside hidden content", probe.focus.outcome, "pass");
      await increase.click();
      const submitted = () =>
        page.locator("form").evaluate((el) => new FormData(el).get("quantity"));
      check("Increment", await submitted(), "1");
      await page.locator("form").evaluate((el) => el.reset());
      check("Reset", await submitted(), "0");
    },
    attribution: async ({ page, open }) => {
      for (const id of ["order--original", "order--repaired"]) {
        await open("shop", id);
        if (id === "order--original") await meet(page);
        const reported = page.waitForEvent("pageerror");
        await page.evaluate(() => {
          for (let i = 0; i < 2; i++) window.reportError(new Error("Same startup error"));
        });
        await reported;
      }
      throw new Error("Interrupted after both stories");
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
  ["pass", "pass", "pass", "pass", "error", "error", "error", "unknown", "fail", "error"],
);
assert.equal(exitCode, 3);
assert.equal(origins.size, 1);
assert.equal(report.results[0].storyId, "order--repaired");
assert.deepEqual(
  report.results
    .filter((r) => r.suite === "attribution")
    .map((r) => [r.renderer, r.storyId, r.reason]),
  [
    ["shop", "order--original", "Same startup error"],
    ["shop", "order--repaired", "Same startup error"],
    ["shop", "order--repaired", "Interrupted after both stories"],
  ],
);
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
