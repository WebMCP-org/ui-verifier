import assert from "node:assert/strict";
import { contrastRatios } from "@mcp-b/ui-verifier/browser/contrast";
import { checkReachability } from "@mcp-b/ui-verifier/browser/controls";
import { runBrowserMatrix } from "@mcp-b/ui-verifier/runner/matrix";
import { observeKeyboard, focusDestination } from "@mcp-b/ui-verifier/runner/keyboard";
import { scoreSample } from "@mcp-b/ui-verifier/runner/score";
import { scanStories } from "@mcp-b/ui-verifier/runner/stories";
import { readFileSync } from "node:fs";
import { checkComparison } from "./check-comparison.mjs";
import { checkCalibration } from "./check-calibration.mjs";
import { checkFormOwners } from "./check-form-owners.mjs";
import { checkShadowLayout } from "./check-shadow.mjs";

// The same library can drive bespoke behavior in a project with one book.
export async function checkMatrix(directory, native) {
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
        const [maximum, selected, translucent, near] = await page.evaluate(contrastRatios, [
          { foreground: "#fff", backgrounds: ["#000"] },
          { foreground: "#fff", backgrounds: ["#fff", "rgb(0 0 0 / 50%)"] },
          { foreground: "rgb(0 0 0 / 50%)", backgrounds: ["#fff"] },
          { foreground: "#777", backgrounds: ["#fff"] },
        ]);
        assert.equal(maximum, 21);
        assert.ok(selected > 3.9 && selected < 4.1);
        assert.equal(translucent, selected);
        assert.ok(near > 4.47 && near < 4.5);
        await assert.rejects(
          page.evaluate(contrastRatios, [
            { foreground: "#000", backgrounds: ["#fff"] },
            { foreground: "#000", backgrounds: ["transparent"] },
          ]),
          /opaque combined background/,
        );
        for (const foreground of ["unknown-color", "currentColor", "var(--text)"]) {
          await assert.rejects(
            page.evaluate(contrastRatios, [{ foreground, backgrounds: ["#fff"] }]),
            /color/i,
          );
        }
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
        if (native) {
          await checkFormOwners(page.context());
          await checkShadowLayout(page);
        }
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
  assert.deepEqual(
    report.timings.map(({ browser, suite }) => [browser, suite]),
    report.selected.map((suite) => ["chromium", suite]),
  );
  assert.ok(
    report.timings.every(({ durationMs }) => Number.isSafeInteger(durationMs) && durationMs >= 0),
  );
  assert.equal(origins.size, 1);
  if (!native) await checkCalibration(directory);
  else await checkComparison(directory);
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
}
