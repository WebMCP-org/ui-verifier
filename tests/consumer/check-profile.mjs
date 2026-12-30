import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serveStorybook } from "@mcp-b/ui-verifier/runner/preview-server";
import { isReport } from "@mcp-b/ui-verifier/report";

const json = (file) => JSON.parse(readFileSync(file, "utf8"));

export async function checkProfile(page) {
  const health = json("build-profile/health.json");
  const { samples, problems } = health.verification;
  assert.deepEqual(problems, []);
  assert.deepEqual(
    samples.map((sample) => sample.width).sort((a, b) => a - b),
    [320, 1280],
  );
  assert.doesNotMatch(JSON.stringify(health), /Leave inside|renderMs|"witness"/);
  for (const sample of samples) {
    assert.equal(sample.revision, health.revision);
    assert.equal(sample.screenSteps.length, 4);
    const { reports } = json(
      "results/profile/current-" + (sample.width === 320 ? "phone" : "laptop") + "-shop.json",
    );
    assert.deepEqual(
      reports.map((run) => run.storyId),
      ["checkout--extra-update", "checkout--stable-note"],
    );
    for (const [index, run] of reports.entries()) {
      assert.ok(isReport(run));
      assert.equal(run.environment.stage, "played");
      assert.equal(run.exitCode, 0);
      assert.doesNotMatch(JSON.stringify(run), /Leave inside/);
      const steps = run.findings.filter((f) => f.screenStep);
      assert.equal(steps.find((f) => f.ruleId === "ST09").outcome, "pass");
      const result = steps.find((f) => f.ruleId === "commits");
      assert.equal(result.severity, "warn");
      assert.equal(result.outcome, index === 0 ? "fail" : "pass");
      const finding = sample.screenSteps.find((s) => s.id === run.storyId && s.rule === "commits");
      assert.equal(finding.outcome, result.outcome);
      assert.deepEqual(finding.render, {
        commits: index === 0 ? 1 : 0,
        limit: 0,
        controlCommits: 1,
      });
    }
  }

  const { entries } = json("build-profile/index.json");
  const docs = Object.values(entries).find((e) => e.type === "docs" && e.title === "Health");
  const book = await serveStorybook("build-profile");
  try {
    await page.goto(book.base + "/iframe.html?viewMode=docs&id=" + docs.id);
    const panel = page.locator(".system-health");
    await panel.getByText("All reports", { exact: true }).click();
    await panel.getByRole("button", { name: "Test results", exact: true }).click();
    const chart = panel.getByRole("group", { name: "Screen steps by result" });
    assert.deepEqual(await chart.locator("dt").allTextContents(), ["Passed", "Advisory"]);
    assert.deepEqual(await chart.locator("dd").allTextContents(), ["3", "1"]);
    await panel.getByRole("button", { name: "Screen steps", exact: true }).click();
    const rows = panel.locator(".health-rows details");
    await panel.getByRole("searchbox").fill("advisory");
    assert.equal(await rows.count(), 1);
    const first = rows.first();
    await first.locator("summary").press("Enter");
    assert.match(await first.innerText(), /1 commit.*limit 0/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await book.close();
  }
}
