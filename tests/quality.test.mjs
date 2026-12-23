import assert from "node:assert/strict";
import test from "node:test";
import {
  checkBaseline,
  compareBaseline,
  requiredCases,
  summarize,
} from "../src/storybook/quality.ts";

await test("requires every composition/environment and verifier control exactly once", () => {
  assert.deepEqual(
    requiredCases({
      surfaces: ["composer", "settings"],
      environments: [{ id: "narrow" }, { id: "dark" }],
      controls: ["clipped"],
    }),
    [
      "composer / narrow",
      "composer / dark",
      "settings / narrow",
      "settings / dark",
      "verifier / clipped",
    ],
  );
  assert.throws(
    () =>
      requiredCases({ surfaces: ["same", "same"], environments: [{ id: "wide" }], controls: [] }),
    /distinct/,
  );
});

const expected = ["composer / narrow", "settings / dark"];
const processResult = { code: 0, timedOut: false };
function raw(statuses = ["passed", "passed"]) {
  return {
    success: statuses.every((status) => status === "passed"),
    execution: {
      reason: statuses.every((status) => status === "passed") ? "passed" : "failed",
      unhandledErrors: [],
    },
    numTotalTests: statuses.length,
    numPassedTests: statuses.filter((s) => s === "passed").length,
    numFailedTests: statuses.filter((s) => s === "failed").length,
    numPendingTests: statuses.filter((s) => s === "pending").length,
    numTodoTests: statuses.filter((s) => s === "todo").length,
    testResults: [
      {
        assertionResults: statuses.map((status, index) => ({
          fullName: expected[index],
          status,
          failureMessages: status === "failed" ? ["A real assertion failed"] : [],
        })),
      },
    ],
  };
}

await test("distinguishes real failures from an incomplete or invalid measurement", () => {
  assert.equal(summarize(raw(), processResult, expected).status, "passed");
  const failure = summarize(raw(["passed", "failed"]), { code: 1, timedOut: false }, expected);
  assert.equal(failure.status, "failed");
  assert.deepEqual(failure.failed, [expected[1]]);
  assert.deepEqual(failure.failures[0].messages, ["A real assertion failed"]);
  const brokenVerifier = raw(["failed"]);
  brokenVerifier.testResults[0].assertionResults[0].fullName = "verifier / missing-control";
  assert.equal(
    summarize(brokenVerifier, { code: 1, timedOut: false }, ["verifier / missing-control"]).status,
    "incomplete",
  );
  for (const incomplete of [
    null,
    { testResults: "corrupt" },
    { ...raw(), numFailedTests: 1 },
    { ...raw(), numPassedTests: 1 },
    { ...raw(), numPendingTests: 1 },
    { ...raw(), reportError: "could not read all results" },
    { ...raw(), testResults: [...raw().testResults, null] },
    raw(["passed"]),
    raw(["passed", "pending"]),
    raw(["passed", "todo"]),
    {},
  ]) {
    assert.equal(summarize(incomplete, processResult, expected).status, "incomplete");
  }
  const duplicate = raw();
  duplicate.testResults[0].assertionResults[1].fullName = expected[0];
  assert.equal(summarize(duplicate, processResult, expected).status, "incomplete");
  const extra = raw();
  extra.testResults[0].assertionResults.push({ fullName: "unexpected", status: "passed" });
  assert.equal(summarize(extra, processResult, expected).status, "incomplete");
  assert.equal(summarize(raw(), { code: 0, timedOut: true }, expected).status, "incomplete");
  assert.equal(summarize(raw(), { code: 1, timedOut: false }, expected).status, "incomplete");
  for (const abnormal of [
    { code: null, signal: "SIGTERM", timedOut: false },
    { code: 2, timedOut: false },
    { code: 0, timedOut: false },
  ]) {
    assert.equal(summarize(raw(["passed", "failed"]), abnormal, expected).status, "incomplete");
  }
  for (const inconsistent of [
    { ...raw(["passed", "failed"]), success: true },
    { ...raw(["passed", "failed"]), execution: { reason: "passed", unhandledErrors: [] } },
  ]) {
    assert.equal(
      summarize(inconsistent, { code: 1, timedOut: false }, expected).status,
      "incomplete",
    );
  }
  assert.equal(
    summarize(
      {
        ...raw(),
        execution: { reason: "passed", unhandledErrors: [{ message: "late rejection" }] },
      },
      processResult,
      expected,
    ).status,
    "incomplete",
  );
  assert.equal(
    summarize(
      { ...raw(), execution: { reason: "interrupted", unhandledErrors: [] } },
      processResult,
      expected,
    ).status,
    "incomplete",
  );
});

await test("freezes verifier and environment while tracking resolved and regressed cases separately", () => {
  const expected = ["a", "b"];
  const baseline = {
    schemaVersion: 1,
    verifier: { test: "original" },
    environment: { node: "same" },
    result: {
      status: "failed",
      expected: 2,
      executed: 2,
      passed: ["a"],
      failed: ["b"],
      issues: [],
    },
  };
  const current = { ...baseline, result: { ...baseline.result, passed: ["b"], failed: ["a"] } };
  const verifier = { test: "original", script: "browser" };
  const environment = { node: "24", scale: 1 };
  checkBaseline(
    { ...baseline, verifier, environment },
    {
      schemaVersion: 1,
      verifier: { script: "browser", test: "original" },
      environment: { scale: 1, node: "24" },
    },
    expected,
  );
  for (const changes of [
    { schemaVersion: 2 },
    { environment: {} },
    { verifier: {} },
    { verifier: { test: "" } },
  ]) {
    assert.throws(
      () => compareBaseline({ ...baseline, ...changes }, { ...current, ...changes }, expected),
      /Invalid quality baseline/,
    );
  }
  assert.throws(
    () =>
      compareBaseline(
        baseline,
        { ...current, result: { ...current.result, status: "incomplete" } },
        expected,
      ),
    /incomplete run/,
  );
  assert.deepEqual(compareBaseline(baseline, current, expected), {
    resolved: ["b"],
    regressed: ["a"],
  });
  assert.throws(
    () => compareBaseline(baseline, { ...current, verifier: { test: "weakened" } }, expected),
    /verifier changed/,
  );
  assert.throws(
    () => compareBaseline(baseline, { ...current, environment: { node: "different" } }, expected),
    /environment changed/,
  );
  assert.throws(
    () =>
      compareBaseline(
        { ...baseline, result: { ...baseline.result, status: "incomplete" } },
        current,
        expected,
      ),
    /incomplete run/,
  );
  for (const invalid of [{}, null, false, 0, ""])
    assert.throws(() => compareBaseline(invalid, current, expected), /Invalid quality baseline/);
  for (const result of [
    { ...baseline.result, status: "passed" },
    { ...baseline.result, executed: 1 },
    { ...baseline.result, expected: 3 },
    { ...baseline.result, issues: ["runtime error"] },
    { ...baseline.result, failed: ["verifier / missing-control"] },
    { status: "unknown", passed: [], failed: [] },
    { status: "passed", passed: null, failed: [] },
    { status: "failed", passed: ["a"], failed: ["a"] },
    { ...baseline.result, passed: ["unexpected"], failed: ["b"] },
    {
      ...baseline.result,
      status: "passed",
      passed: ["wrong-case-1", "wrong-case-2"],
      failed: [],
    },
    {
      ...baseline.result,
      status: "passed",
      expected: 1,
      executed: 1,
      passed: ["a"],
      failed: [],
    },
  ]) {
    assert.throws(
      () => compareBaseline(baseline, { ...current, result }, expected),
      /Invalid quality current run result/,
    );
    assert.throws(
      () => compareBaseline({ ...baseline, result }, current, expected),
      /Invalid quality baseline result/,
    );
  }
});

await test("rejects empty product matrices, ambiguous controls and duplicate comparison keys", () => {
  const contract = {
    surfaces: ["cart"],
    environments: [{ id: "small" }],
    controls: ["missing button"],
  };
  for (const change of [
    { surfaces: [] },
    { environments: [] },
    { surfaces: ["verifier"] },
    { controls: [" "] },
  ]) {
    assert.throws(() => requiredCases({ ...contract, ...change }), /distinct|reserved/);
  }
  assert.throws(() => summarize(raw(), processResult, []), /distinct/);
  assert.throws(() => summarize(raw(), processResult, ["cart", "cart"]), /distinct/);
});
