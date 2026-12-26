import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildHealthPage } from "@mcp-b/ui-verifier/dashboard/build";

export async function checkSavedPage(browser, health) {
  const marker = "Café </script><script>window.unexpected = true</script> ←";
  const report = JSON.stringify({ ...health, marker }, null, 2) + "\n";
  const entry = "./standalone.tsx";
  await assert.rejects(buildHealthPage({ entry, report: "{}" }), /Unsupported health/);
  const html = await buildHealthPage({ entry, report });
  const path = resolve("saved.html");
  writeFileSync(path, html);
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, offline: true });
  try {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (request) => {
      if (/^https?:/.test(request.url())) errors.push(request.url());
    });
    await page.addInitScript(() => {
      window.violations = [];
      window.addEventListener("securitypolicyviolation", (event) =>
        window.violations.push(event.effectiveDirective),
      );
    });
    await page.goto(pathToFileURL(path).href);
    await page.getByRole("heading", { name: "Direct checks" }).waitFor({ timeout: 8000 });
    assert.equal(await page.getByRole("button", { name: "Refresh" }).count(), 0);
    assert.equal(await page.evaluate(() => window.unexpected), undefined);
    await page.getByText("All reports", { exact: true }).press("Enter");
    await page.getByRole("button", { name: "Styles", exact: true }).click();
    await page.getByRole("button", { name: "Unobserved" }).click();
    await page.getByRole("searchbox").fill("--orders-emphasis");
    const blue = page.locator(".health-rows details").filter({ hasText: "--orders-blue" }).first();
    await blue.locator("summary").first().press("Enter");
    assert.match(await blue.innerText(), /Referenced only in token definitions/);
    assert.match(await blue.innerText(), /--orders-emphasis/);
    for (const line of [3, 4]) {
      const link = blue.getByRole("link", { name: "tokens.css:" + line, exact: true });
      assert.ok((await link.getAttribute("href")).endsWith("/tokens.css#L" + line));
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole("button", { name: "Stories", exact: true }).click();
    await page.getByRole("searchbox").fill("repaired");
    const results = page.locator(".health-rows summary");
    assert.equal(await results.count(), 1);
    await results.first().press("Enter");
    assert.match(await page.locator(".health-rows").innerText(), /Repaired/);
    assert.equal(await page.locator("a[href*='?path=']").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const downloaded = page.waitForEvent("download");
    await page.getByRole("link", { name: "JSON" }).click();
    assert.equal(readFileSync(await (await downloaded).path(), "utf8"), report);
    assert.deepEqual(await page.evaluate(() => window.violations), []);
    assert.deepEqual(errors, []);
    console.log(
      "Saved dashboard filters offline and downloads its original snapshot byte for byte.",
    );
  } finally {
    await page.close();
  }
}
