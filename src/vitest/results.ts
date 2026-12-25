import { isDeepStrictEqual } from "node:util";
import type { JsonTestResults } from "vitest/node";
import type { runCommand } from "./shards.ts";

export interface QualityContract {
  surfaces: readonly string[];
  environments: readonly { id: string }[];
  controls: readonly string[];
}
export interface QualityContext {
  schemaVersion: 1;
  verifier: Readonly<Record<string, string>>;
  environment: Readonly<Record<string, string | number | boolean>>;
}
export interface QualityResult {
  status: "passed" | "failed" | "incomplete";
  expected: number;
  executed: number;
  passed: string[];
  failed: string[];
  issues: string[];
  failures: { name: string; messages: string[] | null }[];
}
export interface QualityReport extends QualityContext {
  result: QualityResult;
}

function requireNames(names: readonly string[]) {
  if (
    !names.length ||
    new Set(names).size !== names.length ||
    names.some((name) => typeof name !== "string" || !name.trim())
  ) {
    throw new Error("The quality contract must contain distinct, nonempty required cases.");
  }
}

const controlPrefix = "verifier / ";
/** Match Vitest's full test names. Controls test the verifier itself. */
export function requiredCases({ surfaces, environments, controls }: QualityContract) {
  requireNames(surfaces);
  requireNames(environments.map(({ id }) => id));
  if (controls.length) requireNames(controls);
  const names = surfaces.flatMap((surface) => environments.map(({ id }) => `${surface} / ${id}`));
  if (names.some((name) => name.startsWith(controlPrefix)))
    throw new Error("The verifier prefix is reserved for controls.");
  names.push(...controls.map((control) => controlPrefix + control));
  requireNames(names);
  return names;
}

type RawReport = Partial<JsonTestResults> & {
  execution?: { reason: string; unhandledErrors: readonly unknown[] };
  reportError?: string;
};
/** Require a normal process exit and one assertion result for every case. */
export function summarize(
  report: RawReport | null,
  processResult: Awaited<ReturnType<typeof runCommand>>,
  expected: readonly string[],
): QualityResult {
  requireNames(expected);
  const raw = report ?? {};
  const issues: string[] = [];
  if (raw.reportError) issues.push(raw.reportError);
  const suites = Array.isArray(raw.testResults) ? raw.testResults : [];
  const results = suites
    .flatMap((suite) => {
      if (Array.isArray(suite?.assertionResults)) return suite.assertionResults;
      issues.push("A test module has no assertion results.");
      return [];
    })
    .filter((result) => {
      if (typeof result?.fullName === "string") return true;
      issues.push("Missing case name.");
      return false;
    });
  const seen = new Set<string>();
  for (const result of results) {
    if (seen.has(result.fullName)) issues.push(`Duplicate case: ${result.fullName}`);
    seen.add(result.fullName);
    if (!expected.includes(result.fullName)) issues.push(`Unexpected case: ${result.fullName}`);
    if (!["passed", "failed"].includes(result.status)) {
      issues.push(`Unexecuted case: ${result.fullName} (${result.status})`);
    }
  }
  for (const name of expected) {
    if (!seen.has(name)) issues.push(`Missing case: ${name}`);
  }
  if (raw.numTotalTests !== expected.length)
    issues.push("Reported test total differs from the contract.");
  if (processResult.timedOut) issues.push("Vitest process timed out.");
  if (!raw.execution || (raw.execution.reason !== "passed" && raw.execution.reason !== "failed")) {
    issues.push("Vitest run did not report a normal completion.");
  }
  if (!Array.isArray(raw.execution?.unhandledErrors) || raw.execution.unhandledErrors.length)
    issues.push("Vitest suite had an unhandled runtime error.");
  if (suites.some((suite) => suite?.message))
    issues.push("Vitest suite reported an error outside its cases.");
  const failed = results
    .filter((result) => result.status === "failed")
    .map((result) => result.fullName);
  if (failed.some((name) => name.startsWith(controlPrefix))) {
    issues.push("A verifier control failed. This run cannot measure product quality.");
  }
  const passed = results
    .filter((result) => result.status === "passed")
    .map((result) => result.fullName);
  if (
    raw.numPassedTests !== passed.length ||
    raw.numFailedTests !== failed.length ||
    raw.numPendingTests !== 0 ||
    raw.numTodoTests !== 0
  ) {
    issues.push("Vitest totals disagree with the completed cases.");
  }
  const expectedSuccess = failed.length === 0;
  if (
    processResult.signal ||
    processResult.code !== (expectedSuccess ? 0 : 1) ||
    raw.success !== expectedSuccess ||
    raw.execution?.reason !== (expectedSuccess ? "passed" : "failed")
  ) {
    issues.push("Vitest process did not complete consistently with its assertions.");
  }
  return {
    status: issues.length ? "incomplete" : failed.length ? "failed" : "passed",
    expected: expected.length,
    executed: passed.length + failed.length,
    passed,
    failed,
    issues,
    failures: results
      .filter((result) => result.status === "failed")
      .map((result) => ({
        name: result.fullName,
        messages: result.failureMessages,
      })),
  };
}

function validateContext(context: QualityContext, label: string) {
  const fields = (value: object) =>
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0;
  if (
    context?.schemaVersion !== 1 ||
    !fields(context.verifier) ||
    Object.values(context.verifier).some((v) => typeof v !== "string" || !v.trim()) ||
    !fields(context.environment) ||
    Object.values(context.environment).some(
      (v) => !(typeof v === "boolean" || Number.isFinite(v) || (typeof v === "string" && v.trim())),
    )
  )
    throw new Error(`Invalid quality ${label}.`);
}

function validateResult(result: QualityResult, expected: readonly string[], label: string) {
  if (result?.status === "incomplete")
    throw new Error(`An incomplete run cannot serve as the ${label}.`);
  if (
    !result ||
    !["passed", "failed"].includes(result.status) ||
    result.expected !== expected.length ||
    result.executed !== result.expected ||
    !Array.isArray(result.issues) ||
    result.issues.length !== 0 ||
    !Array.isArray(result.passed) ||
    !Array.isArray(result.failed) ||
    (result.status === "passed") !== (result.failed.length === 0) ||
    result.passed.length + result.failed.length !== result.expected ||
    new Set([...result.passed, ...result.failed]).size !== result.expected ||
    [...result.passed, ...result.failed].some((name) => !expected.includes(name)) ||
    result.failed.some((name) => name.startsWith(controlPrefix))
  )
    throw new Error(`Invalid quality ${label} result.`);
}

/** Verify the recorded contract and environment before launching the browser. */
export function checkBaseline(
  baseline: QualityReport,
  current: QualityContext,
  expected: readonly string[],
) {
  requireNames(expected);
  validateContext(baseline, "baseline");
  validateResult(baseline.result, expected, "baseline");
  validateContext(current, "current run");
  if (!isDeepStrictEqual(baseline.verifier, current.verifier)) {
    throw new Error(
      "The verifier changed. Review its changes and establish a new baseline before continuing.",
    );
  }
  if (!isDeepStrictEqual(baseline.environment, current.environment)) {
    throw new Error(
      "The execution environment changed. Establish a baseline in the current environment.",
    );
  }
}

export function compareBaseline(
  baseline: QualityReport,
  current: QualityReport,
  expected: readonly string[],
) {
  checkBaseline(baseline, current, expected);
  validateResult(current.result, expected, "current run");
  return {
    resolved: baseline.result.failed.filter((name) => current.result.passed.includes(name)),
    regressed: baseline.result.passed.filter((name) => current.result.failed.includes(name)),
  };
}
