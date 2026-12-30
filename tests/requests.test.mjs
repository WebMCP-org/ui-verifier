import assert from "node:assert/strict";
import { test } from "node:test";
import { BlockedRequests, requestWarnings } from "../src/runner/requests.ts";

void test("show a startup warning without blaming a control or exposing page text", () => {
  const blocked = new BlockedRequests();
  const report = () => ({
    storyId: "orders--pending",
    environment: blocked.fields(),
    findings: [{ ruleId: "AX07", coverage: { position: 1 }, subject: "Private text" }],
  });
  assert.deepEqual(requestWarnings([report()]), []);
  blocked.add("script");
  const [first] = requestWarnings([report()]);
  assert.equal(first, "orders--pending · 1 blocked request (script)");
  blocked.add("fetch");
  blocked.add("script");
  assert.deepEqual(blocked.fields(), { blockedRequests: 3, blockedResourceTypes: "fetch, script" });
});

void test("keep a large CLI scan readable and point back to the complete JSON", () => {
  const reports = Array.from({ length: 8 }, (_, i) => ({
    storyId: "orders--" + i,
    environment: { blockedRequests: 7, blockedResourceTypes: "fetch" },
    findings: Array.from({ length: 7 }, (_, j) => ({
      ruleId: "AX07",
      coverage: { position: j + 1 },
      witness: { blockedRequests: 1 },
    })),
  }));
  const messages = requestWarnings(reports);
  assert.equal(messages.length, 7);
  assert.match(messages[0], /check controls 1, 2, 3, 4, 5…$/);
  assert.match(messages[5], /5 of 8 affected stories/);
  assert.match(messages[6], /--json/);
});
