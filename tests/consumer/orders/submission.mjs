/** A project can add a behavioral measurement without changing the browser runner. */
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { compareStories, selectSignals } from "@mcp-b/ui-verifier/comparison";
import { readHealthRevision } from "@mcp-b/ui-verifier/health/builds";
import { proveComparison } from "@mcp-b/ui-verifier/lean/comparison";
import { runBrowserMatrix } from "@mcp-b/ui-verifier/runner/matrix";

const { values } = parseArgs({
  options: { prove: { type: "boolean" }, json: { type: "boolean" } },
});
const directory = "build-react";
const revision = readHealthRevision(directory);
const observations = ["order--original", "order--repaired"].map((id) => ({ id, samples: [] }));
const suites = {};
for (const row of observations) {
  for (const repeat of [0, 1]) {
    suites[row.id + "-" + repeat] = async ({ page, open, check }) => {
      await open("shop", row.id);
      await page.getByRole("button", { name: "Increase" }).click();
      const quantity = page.getByRole("textbox", { name: "Quantity" });
      check("Increment reached the form", await quantity.inputValue(), "1");
      const form = page.locator("form");
      await form.evaluate((el) => el.reset());
      const visible = await quantity.inputValue();
      check("Visible quantity reset", visible, "0");
      const entries = await form.evaluate((el) => new FormData(el).getAll("quantity"));
      check("Exactly one quantity", entries.length, 1);
      row.samples[repeat] = [visible, entries[0]];
    };
  }
}
const { exitCode, report } = await runBrowserMatrix({
  books: { shop: { directory } },
  engines: ["chromium"],
  concurrency: 2,
  suites,
});
assert.equal(exitCode, 0, JSON.stringify(report.results.filter((row) => row.outcome !== "pass")));
assert.equal(report.revisions.shop, revision);
assert.equal(readHealthRevision(directory), revision);
const input = { signals: ["Displayed quantity", "Form entry"], observations };
const comparison = compareStories(input);
assert.equal(selectSignals(comparison, [0]).unresolved, 1);
assert.deepEqual(comparison.minimal, [[1]]);
const certificate = values.prove ? proveComparison(revision, input) : undefined;
if (values.json) console.log(JSON.stringify({ revision, input, comparison, certificate }, null, 2));
else {
  for (const row of observations)
    console.log(row.id, "showed", row.samples[0][0], "and submitted", row.samples[0][1]);
  console.log("Only the form entry distinguishes the stories across both runs.");
}
