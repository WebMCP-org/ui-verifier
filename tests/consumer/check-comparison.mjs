import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareStorybook } from "@mcp-b/ui-verifier/runner/comparison";

// Two stories, two repeats, two stages. A timeout on one visit used to
// invalidate seven completed captures and require starting from scratch.
export async function checkComparison(directory) {
  const out = "retry.json";
  const calls = [];
  const run = async (fail) =>
    compareStorybook(directory, {
      book: "shop",
      timeout: 12000,
      retryTimeout: 16000,
      out,
      concurrency: 2,
      async ready(page, id, stage, timeout) {
        calls.push({ id, stage, timeout });
        if (calls.length === 1) {
          if (fail) throw new Error("Unsuccessful play");
          await page.waitForFunction(() => false, undefined, { timeout: 25 });
        }
        await page.waitForFunction((id) => window.__uiVerifier?.storyId === id, id, { timeout });
        const complete = await page.evaluate(() => window.__uiVerifier?.completed);
        assert.equal(complete, true);
      },
    });
  const result = await run(false);
  assert.equal(result.retries.length, 1);
  assert.equal(calls.length, 9);
  assert.deepEqual(calls.at(-1), { ...calls[0], timeout: 16000 });
  assert.equal(result.comparison.stories, 2);
  calls.length = 0;
  await assert.rejects(run(true), /Unsuccessful play/);
  assert.equal(calls.length, 8);
  assert.equal(JSON.parse(readFileSync(out, "utf8")).outcome, "unknown");
  console.log(
    "Only a timed-out visit was retried. An unsuccessful play invalidated the saved comparison.",
  );
}
