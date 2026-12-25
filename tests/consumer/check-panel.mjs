import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { events } from "@mcp-b/ui-verifier/storybook/channel";
import { isReport } from "@mcp-b/ui-verifier/report";
import { verifyMountedStory } from "@mcp-b/ui-verifier/runner/preview-server";

// The manager and runner consume different transports. Both must reject an
// empty reply even when it carries exactly the identity they requested.
export async function checkPanel(page, base) {
  const storyId = "order--repaired";
  await page.setViewportSize({ width: 1220, height: 850 });
  await page.goto(base + "/?path=/story/" + storyId + "&addonPanel=mcp-b%2Fui-verifier%2Fpanel");
  await page.getByText("UI Verifier", { exact: true }).first().click();
  const panel = page.getByRole("region", { name: "UI Verifier" });
  const exported = panel.getByRole("button", { name: "Export JSON" });
  const passed = panel.locator('details[data-rule="FC01"][data-outcome="pass"]').first();
  await passed.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), exported.click()]);
  const report = JSON.parse(readFileSync(await download.path(), "utf8"));
  assert.ok(isReport(report));
  assert.equal(report.storyId, storyId);
  assert.equal(report.exitCode, 0);

  await page.evaluate(
    ({ events, report }) => {
      const channel = window.__STORYBOOK_ADDONS_CHANNEL__;
      channel.once(events.check, (identity) => {
        channel.emit(events.result, { ...report, ...identity, findings: [] });
      });
      channel.emit(events.ready, { storyId: report.storyId, inputRevision: "unavailable" });
    },
    { events, report },
  );
  await panel
    .getByRole("status")
    .filter({ hasText: /^Error/ })
    .waitFor();
  assert.ok(await exported.isDisabled());
  assert.equal(await passed.count(), 0);
  await panel.getByRole("button", { name: "Replay" }).click();
  await passed.waitFor();

  await page.goto("about:blank");
  await page.evaluate((report) => {
    window.__uiVerifier = {
      storyId: report.storyId,
      inputRevision: report.inputRevision,
      verify: async (runId) => ({ ...report, runId, findings: [] }),
    };
  }, report);
  const incomplete = await verifyMountedStory(page, storyId, 2000);
  assert.equal(incomplete.exitCode, 3);
  assert.equal(incomplete.findings[0].outcome, "error");
}
