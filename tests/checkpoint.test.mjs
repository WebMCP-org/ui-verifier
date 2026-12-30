import assert from "node:assert/strict";
import { test } from "node:test";
import { collect } from "../src/storybook/inputs.ts";
import { recordStep, screenEvidence, validateScreen } from "../src/storybook/screen.ts";

const contract = {
  id: "orders/invoice",
  version: "1",
  parts: [
    { part: "order" },
    { part: "summary", owner: "order" },
    { part: "invoice", owner: "summary", slot: "body", when: { pending: true } },
  ],
  selectors: { order: "main", summary: "dl", invoice: '[data-name="private selector"]' },
  facts: { pending: true },
};
const step = { name: "Check the pending invoice", kind: "composition", contract };
const parts = [
  { part: "order" },
  { part: "summary", owner: "order" },
  { part: "invoice", owner: "summary", slot: "body" },
];
function configure(overrides = {}) {
  const screen = [{ ...step, contract: { ...contract, ...overrides } }];
  return collect({ targets: { order: { screen } } }, ".", () => {}).targets.order.screen;
}

// Use a genuine report envelope from the story API. Change observations
// afterwards to check the receiving side of the Storybook channel.
async function sample() {
  let message;
  const addReport = (report) => {
    message = structuredClone(report);
  };
  const result = await recordStep({ addReport }, step, {
    reached: false,
    canvasElement: null,
    parts,
    verdict: "pass",
    secret: "private value",
  });
  assert.equal(result.outcome, "unknown");
  assert.equal(message.status, "warning");
  assert.doesNotMatch(JSON.stringify(message), /private|selectors|parts/);
  return message;
}

void test("only the configured declaration and this play can supply the evidence", async () => {
  const message = await sample();
  const target = configure();
  const observe = (steps = target, played = true) => screenEvidence(steps, [message], played)[0];
  assert.equal(observe().outcome, "unknown");
  message.result.data = { reached: true, parts };
  assert.equal(observe().outcome, "pass");
  assert.equal(observe(target, false).outcome, "unknown");
  assert.equal(screenEvidence(target, [message, message], true)[0].outcome, "error");
  for (const changes of [
    { version: "2" },
    { selectors: { ...contract.selectors, invoice: "output" } },
    { scope: "document" },
    { facts: { pending: false } },
    { openRoots: ["order"] },
  ])
    assert.equal(observe(configure(changes)).outcome, "unknown");
  assert.deepEqual(validateScreen([step]), [{ name: step.name, rule: "composition" }]);
  for (const changes of [{ scope: "body" }, { parts: [] }, { parts: [{ part: "a", owner: "a" }] }])
    assert.throws(() => configure(changes));
});

void test("a duplicate, wrong owner or unreviewed slot survives replay without exposing page data", async () => {
  const target = configure();
  const message = await sample();
  const [order, summary, invoice] = parts;
  const observe = (occurrences) => {
    message.result.data = { reached: true, parts: occurrences, outcome: "pass", contract: {} };
    const [result] = screenEvidence(target, [message], true);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    return result;
  };
  assert.equal(observe([order, summary]).observed, "absent");
  assert.equal(observe([order, { ...summary, slot: "children" }, invoice]).outcome, "pass");
  assert.equal(observe([...parts, invoice]).observed, "summary.body, summary.body");
  const moved = observe([order, summary, { ...invoice, owner: "order", text: "private" }]);
  assert.equal(moved.outcome, "fail");
  assert.equal(moved.expected, "summary.body");
  assert.equal(moved.observed, "order.body");
  assert.match(moved.reason, /summary.body.*order.body/);
  const stray = observe([order, summary, { ...invoice, slot: "private" }]);
  assert.equal(stray.outcome, "fail");
  assert.match(stray.observed, /undeclared/);
  for (const item of [
    null,
    undefined,
    { part: "private" },
    { ...invoice, slot: 1 },
    { ...invoice, owner: "private" },
    { part: "invoice", slot: "body" },
  ])
    assert.equal(observe([...parts, item]).outcome, "unknown");
  for (const data of [
    null,
    { parts },
    { reached: false, parts },
    { problem: "partial", reached: true, parts },
    { reached: true, parts: {} },
  ]) {
    message.result.data = data;
    assert.equal(screenEvidence(target, [message], true)[0].outcome, "unknown");
  }
});
