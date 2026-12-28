import assert from "node:assert/strict";
import { runBrowserCalibration } from "@mcp-b/ui-verifier/runner/calibration";

// Use the order's real HTML form. The third page has the same missing
// quantity as the second, but an unhandled page error invalidates its result.
export async function checkCalibration(directory) {
  const missing = [{ id: "submitted", code: "missing" }];
  const result = await runBrowserCalibration({
    books: { shop: { directory } },
    engines: ["chromium"],
    scenarios: {
      quantity: {
        storyId: "order--repaired",
        book: "shop",
        plan: {
          checks: [{ id: "submitted", coverage: 1 }],
          controls: [
            { id: "original", witness: "quantity", failures: [] },
            { id: "renamed", witness: "items", failures: missing },
            { id: "error", witness: "broken", failures: missing },
            { id: "inactive", witness: "unapplied", failures: missing },
          ],
        },
        async prepare(page, id) {
          const field = page.locator('input[name="quantity"]');
          if (id === "renamed" || id === "error")
            await field.evaluate(
              (el, name) => {
                el.name = name;
              },
              id === "renamed" ? "items" : "broken",
            );
          return page.locator('form input[type="hidden"]').getAttribute("name");
        },
        async inspect(page) {
          const submitted = await page
            .locator("form")
            .evaluate((el) => new FormData(el).get("quantity"));
          if (await page.locator('[name="broken"]').count()) {
            const reported = page.waitForEvent("pageerror");
            await page.evaluate(() => window.reportError(new Error("Unrelated form error")));
            await reported;
          }
          return [
            {
              id: "submitted",
              coverage: 1,
              ...(submitted === null ? { outcome: "fail", code: "missing" } : { outcome: "pass" }),
            },
          ];
        },
      },
    },
  });
  assert.equal(result.outcome, "unknown");
  const [group] = result.results;
  assert.deepEqual(
    group.controls.map((row) => row.verdict),
    ["allowed", "caught", "inconclusive", "inconclusive"],
  );
  assert.match(group.evidence[2].error, /Unrelated form error/);
  assert.equal(group.evidence[3].witness, "quantity");
  assert.deepEqual(group.evidence[3].checks, []);
}
