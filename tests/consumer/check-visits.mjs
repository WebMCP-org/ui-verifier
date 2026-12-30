import assert from "node:assert/strict";
import { checkDetails, detailSchedules } from "@mcp-b/ui-verifier/behavior/details";
import { createServer } from "vite";

// Reuse the actual screen and its controlled service. Keep the permutations in
// one test, so the Storybook sidebar only needs a single representative replay.
export async function checkVisits(page) {
  const server = await createServer({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false },
  });
  try {
    await server.listen();
    const { port } = server.httpServer.address();
    await page.goto("http://127.0.0.1:" + port + "/checkout.html");
    const visits = await page.evaluate(
      async () => (await import(new URL("/revisit.ts", location.href).href)).visits,
    );
    const schedules = [...detailSchedules(visits)];
    assert.equal(schedules.length, 15);
    const trials = await page.evaluate(async (schedules) => {
      const { reviewOrder } = await import(new URL("/review-order.ts", location.href).href);
      const { revisit } = await import(new URL("/revisit.ts", location.href).href);
      const results = {};
      for (const [rule, gate] of Object.entries({
        current: undefined,
        recordOnly: (current, incoming) => current.record === incoming.record,
        allowAll: () => true,
        rejectAll: () => false,
      })) {
        const runs = [];
        for (const events of schedules) {
          const sequence = revisit();
          const root = reviewOrder(sequence.service, "repaired", gate);
          document.body.replaceChildren(root);
          const rows = await sequence.run(root, events, async (id) => {
            const button = root.querySelector("header button");
            if (button.textContent !== "Open order " + id)
              throw new Error("Unexpected next order.");
            button.click();
          });
          runs.push(rows);
        }
        results[rule] = runs;
      }
      return results;
    }, schedules);

    const failures = {};
    for (const [rule, runs] of Object.entries(trials)) {
      const findings = runs.map((rows, i) =>
        checkDetails(rule, { events: schedules[i] }, rows, "browser"),
      );
      assert.equal(findings.length, schedules.length);
      assert.ok(findings.every((f) => f.outcome === "pass" || f.outcome === "fail"));
      failures[rule] = findings.filter((f) => f.outcome === "fail").length;
      if (rule === "recordOnly") {
        // Some stale displays repair themselves before a final snapshot.
        assert.ok(
          findings.some(
            (f, i) =>
              f.witness?.checkpoint === 4 && runs[i].at(-1).detail === visits.at(-1).request,
          ),
        );
      }
    }
    assert.deepEqual(failures, { current: 0, recordOnly: 8, allowAll: 14, rejectAll: 15 });
  } finally {
    await server.close();
  }
}
