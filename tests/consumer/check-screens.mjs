import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { events } from "@mcp-b/ui-verifier/storybook/channel";
import { isReport } from "@mcp-b/ui-verifier/report";
import { scanStories } from "@mcp-b/ui-verifier/runner/stories";
import { serveStorybook } from "@mcp-b/ui-verifier/runner/preview-server";
import { checkEditors } from "./check-editors.mjs";
import { checkProfile } from "./check-profile.mjs";
import { checkVisits } from "./check-visits.mjs";

const run = promisify(execFile);
const directory = "build-screens";
const folder = "results/screens";
const storyId = "order--repaired";
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const screenFindings = (report) => report.findings.filter((item) => item.screenStep);

async function checkScans() {
  await assert.rejects(run(process.execPath, ["measure-screens.ts"]), { code: 1 });
  const { samples } = json(folder + "/current-scorecard.json");
  assert.deepEqual(
    samples.map((s) => s.width).sort((a, b) => a - b),
    [320, 1280],
  );
  for (const sample of samples) {
    const { reports } = json(folder + "/" + sample.name);
    assert.ok(reports.every((r) => isReport(r) && r.environment.stage === "played"));
    const [late, original, repaired, reopened] = reports;
    assert.equal(reopened.storyId, "order--return-visit");
    const checks = screenFindings(reopened);
    const detail = checks.find((f) => f.ruleId === "AS03");
    const states = checks.filter((f) => f.ruleId === "composition");
    assert.equal(states.length, 2);
    assert.ok(states.every((f) => f.outcome === "pass" && f.contract.id === "order/summary"));
    assert.equal(detail.ruleId, "AS03");
    assert.equal(detail.severity, "error");
    assert.equal(detail.coverage.checkpoints, 6);
    assert.equal(detail.outcome, "pass");
    assert.deepEqual(
      reports.map((r) => r.exitCode),
      [1, 1, 0, 0],
    );
    assert.deepEqual(
      screenFindings(original)
        .map((f) => f.ruleId)
        .sort(),
      ["AS02", "ST08", "ST09"],
    );
    assert.ok(screenFindings(original).every((f) => f.outcome === "fail"));
    const fail = (report, rule) =>
      screenFindings(report).find((f) => f.ruleId === rule && f.outcome === "fail");
    assert.equal(fail(original, "AS02").witness.startedDuringHold, false);
    assert.equal(fail(original, "ST09").witness.changed, "sameEditor");
    assert.equal(fail(original, "ST08").observed, "2 effects");
    assert.equal(fail(late, "AS02").witness.startedDuringHold, true);
    assert.equal(fail(late, "AS02").witness.availableDuringHold, false);
    assert.equal(screenFindings(late).filter((f) => f.outcome === "pass").length, 2);
    assert.equal(screenFindings(repaired).filter((f) => f.outcome === "pass").length, 3);
    // A visual comparison alone misses the delay between opening and settling.
    for (const key of ["viewportDigest", "treeDigest"]) {
      assert.ok(repaired.environment[key]);
      assert.equal(late.environment[key], repaired.environment[key]);
    }
    assert.doesNotMatch(JSON.stringify({ reports, sample }), /Leave inside/);
  }
  const initial = await scanStories(directory, { initial: true, story: [storyId] });
  const [unplayed] = initial.reports;
  assert.equal(unplayed.exitCode, 2);
  assert.deepEqual(
    screenFindings(unplayed).map((f) => f.outcome),
    ["unknown", "unknown", "unknown"],
  );
}

// Remove only the loading signal. The visible value and settled screen
// stay correct. No extra broken example needs to live in the sidebar.
async function checkPendingInvoice(browser, base) {
  const page = await browser.newPage();
  try {
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        document.querySelector('output[aria-busy="true"]')?.removeAttribute("aria-busy");
      });
      observer.observe(document, {
        attributes: true,
        subtree: true,
        attributeFilter: ["aria-busy"],
      });
    });
    await page.goto(base + "/iframe.html?id=order--return-visit&viewMode=story");
    await page.waitForFunction(() => window.__uiVerifier?.stage === "played");
    const run = await page.evaluate(() => window.__uiVerifier.verify(crypto.randomUUID()));
    assert.equal(run.exitCode, 1);
    const failed = screenFindings(run).filter((item) => item.outcome !== "pass");
    assert.equal(failed.length, 1);
    assert.equal(failed[0].ruleId, "composition");
    assert.equal(failed[0].outcome, "fail");
    assert.equal(failed[0].witness.part, "loading");
    assert.equal(failed[0].expected, "summary.children");
    assert.equal(failed[0].observed, "absent");
    assert.equal(await page.getByLabel("Invoice total").innerText(), "$48");
  } finally {
    await page.close();
  }
}

async function checkComposition(page, local, native) {
  const panel = page.getByRole("region", { name: "UI Verifier" });
  const link = panel.getByRole("link", { name: storyId });
  const remote = panel.locator('details[data-rule="SH01"][data-outcome="pass"]').first();
  const here = panel.locator('details[data-rule="AS02"][data-outcome="pass"]').first();
  const exportReport = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      panel.getByRole("button", { name: "Export JSON" }).click(),
    ]);
    const report = json(await download.path());
    assert.ok(isReport(report));
    assert.equal(report.storyId, storyId);
    return report;
  };
  await page.goto(
    local + "/?path=/story/stock_" + storyId + "&addonPanel=mcp-b%2Fui-verifier%2Fpanel",
  );
  await page.getByText("UI Verifier", { exact: true }).first().click();
  await remote.waitFor();
  assert.equal(await here.count(), 0);
  const href = new URL(await link.getAttribute("href"), local);
  assert.equal(href.origin, native);
  assert.equal(href.searchParams.get("id"), storyId);
  const first = await exportReport();
  // Independently of load order, force a late announcement from the local book.
  await page.evaluate(
    ({ events, storyId }) => {
      const channel = window.__STORYBOOK_ADDONS_CHANNEL__;
      channel.emit(events.changed, storyId);
      channel.emit(events.ready, { storyId, inputRevision: "late-hidden" });
    },
    { events, storyId },
  );
  assert.ok(await remote.isVisible(), "A hidden frame displaced the selected report.");
  assert.equal((await exportReport()).runId, first.runId);
  await panel.getByRole("button", { name: "Replay" }).click();
  await panel.getByText(first.runId.slice(0, 8), { exact: true }).waitFor({ state: "detached" });
  await remote.waitFor();
  const replay = await exportReport();
  assert.notEqual(replay.runId, first.runId);
  assert.notEqual(replay.inputRevision, first.inputRevision);
  await page.goto(local + "/?path=/story/" + storyId + "&addonPanel=mcp-b%2Fui-verifier%2Fpanel");
  await page.getByText("UI Verifier", { exact: true }).first().click();
  await here.waitFor();
  assert.equal(await remote.count(), 0);
  assert.equal(new URL(await link.getAttribute("href"), local).origin, local);
  assert.match(await here.innerText(), /Open order 1043/);
  const current = await exportReport();
  assert.equal(current.exitCode, 0);
  assert.equal(screenFindings(current).length, 3);
}

async function checkDashboard(page, base) {
  const health = json(directory + "/health.json");
  assert.deepEqual(health.verification.problems, []);
  assert.equal(health.screenPlan.length, 12);
  assert.equal(health.verification.samples.length, 2);
  assert.doesNotMatch(JSON.stringify(health), /Leave inside|"witness"/);
  const { entries } = json(directory + "/index.json");
  const docs = Object.values(entries).find(
    (entry) => entry.type === "docs" && entry.title === "Health",
  );
  assert.ok(health.verification.samples.every((sample) => sample.revision === health.revision));
  await page.goto(base + "/iframe.html?viewMode=docs&id=" + docs.id);
  const panel = page.locator(".system-health");
  await panel.getByText("All reports", { exact: true }).click();
  await panel.getByRole("button", { name: "Test results", exact: true }).click();
  const chart = panel.getByRole("group", { name: "Screen steps by result" });
  assert.deepEqual(await chart.locator("dd").allTextContents(), ["8", "4"]);
  const rows = panel.locator(".health-rows details");
  assert.equal(await rows.count(), 12);
  await panel.getByRole("searchbox").fill("1043");
  const first = rows.first();
  await first.locator("summary").press("Enter");
  assert.match(await first.innerText(), /320 × 740.*1280 × 800/);
  assert.match(await first.innerText(), /started only after/);
  assert.match(
    await first.getByRole("link", { name: "Order / Original" }).getAttribute("href"),
    /order--original$/,
  );
  await page.setViewportSize({ width: 320, height: 740 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

const native = await serveStorybook("build-native");
try {
  await run("pnpm", ["run", "build:screens"], {
    env: { ...process.env, ORDERS_NATIVE_URL: native.base },
    maxBuffer: 8 * 1024 * 1024,
  });
  await checkScans();
  const local = await serveStorybook(directory);
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
      page.setDefaultTimeout(15000);
      await checkEditors(page);
      await checkVisits(page);
      await checkPendingInvoice(browser, local.base);
      await checkComposition(page, local.base, native.base);
      await checkDashboard(page, local.base);
      await checkProfile(page);
    } finally {
      await browser.close();
    }
  } finally {
    await local.close();
  }
} finally {
  await native.close();
}
console.log(
  "Screen steps, render counts, equal final views, composition, replay and dashboard checked.",
);
