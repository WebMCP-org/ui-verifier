import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { storyWidth } from "@mcp-b/ui-verifier/storybook/workbench";
import { recommended } from "@mcp-b/ui-verifier";
import { resolvePolicy } from "@mcp-b/ui-verifier/policy";
import { report, isReport } from "@mcp-b/ui-verifier/report";
import {
  serveStorybook,
  verifyMountedStory,
  verifyStory,
} from "@mcp-b/ui-verifier/runner/preview-server";
import { serveAssets, changedPixels, measureAssets } from "@mcp-b/ui-verifier/runner/delivery";
import { checkStyleSupport } from "@mcp-b/ui-verifier/runner/css-support";
import { reviewStories, summarizeRendered } from "@mcp-b/ui-verifier/runner/review";

// A painted story can still throw. A failure before paint uses Storybook's
// error display rather than a rejected navigation or an uncaught exception.
export async function checkStartup(browser) {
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
        if (id === "worker") void navigator.serviceWorker.register("/private-worker.js");
        if (id === "checkout" || id === "worker") {
          document.body.className = "sb-show-errordisplay";
          document.body.innerHTML = '<div class="sb-errordisplay"><h1 id="error-message">Missing order</h1></div>';
        }
      </script>`,
    );
    const preview = await serveStorybook(fixture);
    try {
      const page = await browser.newPage({ serviceWorkers: "block" });
      try {
        const verify = (id) => verifyStory(page, preview.base, id, "light", 5000);
        const worker = await verify("worker");
        assert.equal(worker.exitCode, 3);
        assert.match(worker.findings[0].reason, /blocked service worker registration/);
        assert.equal(worker.environment.blockedServiceWorkerRegistrations, 1);
        assert.doesNotMatch(JSON.stringify(worker), /private-worker/);
        const plain = await verify("checkout");
        assert.equal(plain.exitCode, 3);
        assert.equal(plain.findings[0].reason, "The story failed to render.");
        assert.equal(plain.environment.blockedServiceWorkerRegistrations, undefined);
        await checkFrozenPreview(page);
      } finally {
        await page.close();
      }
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

// A story can freeze its clock before expiry. CI must use its own UTC day.
async function checkFrozenPreview(page) {
  const old = "2019-12-31";
  const policy = resolvePolicy(
    {
      name: "fixture",
      version: "1",
      extends: [recommended],
      rules: { LY01: "error" },
      exceptions: [
        {
          ruleId: "LY01",
          scope: "receipt",
          owner: "shop",
          reason: "Review",
          expires: "2020-01-01",
        },
      ],
    },
    old,
  );
  const before = report(
    { storyId: "receipt", inputRevision: "mounted", runId: "fixture" },
    policy,
    "policy",
    [
      {
        ruleId: "LY01",
        outcome: "fail",
        method: "browser",
        subject: "page",
        scope: "width",
        summary: "Clipped.",
      },
    ],
    {},
    { today: old },
  );
  assert.equal(before.findings[0].severity, "error");
  assert.equal(before.findings[0].exception.expires, "2020-01-01");
  assert.equal(before.exitCode, 0);
  await page.evaluate((run) => {
    window.__uiVerifier = {
      storyId: run.storyId,
      inputRevision: run.inputRevision,
      verify: async (runId) => ({ ...run, runId }),
    };
  }, before);
  const after = await verifyMountedStory(page, "receipt", 5000);
  assert.ok(isReport(after));
  assert.equal(after.findings[0].outcome, "fail");
  assert.equal(after.findings[0].exception, undefined);
  assert.equal(after.exitCode, 1);
}

export async function checkRuntime(page) {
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
}
