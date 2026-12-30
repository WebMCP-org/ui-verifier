import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkQuantityModel } from "@mcp-b/ui-verifier/behavior/quantity";
import type { ControlObservation } from "@mcp-b/ui-verifier/calibration";
import { readHealthRevision } from "@mcp-b/ui-verifier/health/builds";
import { proveQuantityModel } from "@mcp-b/ui-verifier/lean/quantity";
import type { RepairEvidence } from "@mcp-b/ui-verifier/repair";
import type { Report } from "@mcp-b/ui-verifier/report";
import {
  runBrowserMatrix,
  type BrowserSuite,
  type SuiteContext,
} from "@mcp-b/ui-verifier/runner/matrix";
import { verifyMountedStory } from "@mcp-b/ui-verifier/runner/preview-server";
import { orderHealth } from "./config.ts";
import { counter, type Edit, type Writes } from "./counter.ts";
import { predict, type Example } from "./repair-search.ts";
import { studyOptions } from "./scenarios.ts";

const directory = "build-react";
const scenario = studyOptions(false).calibration.scenarios.quantity;
export const controls = scenario.plan;

function protectedRevision(build: string, policy: string) {
  assert.equal(readHealthRevision(directory), build, "The Storybook build changed.");
  const hash = createHash("sha256").update(JSON.stringify({ build, policy, controls }));
  for (const file of [
    "config.ts",
    "policy.ts",
    "scenarios.ts",
    "repair.ts",
    "repair-evidence.ts",
    "repair-search.ts",
  ])
    hash.update(readFileSync(file));
  return hash.digest("hex");
}

function edits(steps: readonly string[] | undefined): Edit[] {
  assert.ok(steps?.length, "The failure has no replayable witness.");
  return steps.map((step) => {
    if (step === "increment" || step === "decrement" || step === "reset") return step;
    throw new Error("This exercise can only repair quantity writes.");
  });
}

async function readOrder({ page }: SuiteContext, steps: Edit[]): Promise<Example> {
  const form = page.locator("form");
  for (const action of steps) {
    if (action === "reset") await form.evaluate((node: HTMLFormElement) => node.reset());
    else
      await page
        .getByRole("button", { name: action === "increment" ? "Increase" : "Decrease" })
        .click();
  }
  const displayed = await page.getByRole("textbox", { name: "Quantity" }).inputValue();
  const entries = await form.evaluate((node: HTMLFormElement) =>
    new FormData(node).getAll("quantity"),
  );
  const [submitted] = entries;
  assert.ok(/^[012]$/.test(displayed) && entries.length === 1 && typeof submitted === "string");
  return { steps, displayed: Number(displayed), submitted };
}

/** Every observation opens the same built story and candidate arguments in a
 * fresh browser context. Only concrete results from a complete run can vote. */
export async function measure(writes: Writes, previous: Example[], prove: boolean) {
  const { book, storyId } = scenario;
  const build = orderHealth(false).revision;
  assert.equal(readHealthRevision(directory), build, "Rebuild the React example.");
  const args = Object.entries(writes)
    .map(([key, value]) => key + ":" + value)
    .join(";");
  const subject = storyId + "?" + args;
  const step = counter(writes);
  const certificate = prove ? proveQuantityModel(step, subject) : undefined;
  const model = certificate?.evidence.input.finding ?? checkQuantityModel(step);
  const trace = model.outcome === "fail" ? edits(model.steps) : undefined;
  const observed = new Map<string, ControlObservation>();
  let report: Report | undefined;
  let witness: Example | undefined;

  const suites: Record<string, BrowserSuite> = {};
  function register(name: string, inspect: BrowserSuite) {
    suites[name] = async (context) => {
      await context.open(book, storyId, undefined, "story", args);
      await inspect(context);
    };
  }
  register("verify", async ({ page, check }) => {
    report = await verifyMountedStory(page, storyId, 15_000);
    check("Mounted the requested story", report.storyId, storyId);
  });
  for (const { id, witness: expected } of controls.controls) {
    register("control-" + id, async ({ page, check }) => {
      const actual = await scenario.prepare(page, id);
      check("Control activation", actual, expected);
      observed.set(id, { id, witness: actual, checks: await scenario.inspect(page) });
    });
  }
  if (trace) {
    register("counterexample", async (context) => {
      const view = await readOrder(context, trace);
      const state = predict(writes, trace);
      context.check(
        "Browser reproduces the model witness",
        [view.displayed, view.submitted],
        [state.quantity, String(state.stored)],
      );
      assert.notEqual(view.submitted, String(view.displayed), "No browser disagreement.");
      witness = view;
    });
  }
  previous.forEach(({ steps, displayed }, index) => {
    register("replay-" + index, async (context) => {
      const view = await readOrder(context, steps);
      context.check(
        "Earlier counterexample stays fixed",
        [view.displayed, view.submitted],
        [displayed, String(displayed)],
      );
    });
  });
  const run = await runBrowserMatrix({
    books: { [book]: { directory } },
    engines: ["chromium"],
    suites,
  });
  assert.equal(
    run.exitCode,
    0,
    JSON.stringify(run.report.results.filter((r) => r.outcome !== "pass")),
  );
  assert.equal(run.report.revisions[book], build);
  assert.ok(report && (!trace || witness));
  const { inputRevision, runId, policyRevision, findings } = report;
  const identity = { storyId, inputRevision, runId };
  const checks = findings
    .filter((f) => f.outcome !== "not_applicable")
    .map((f) => ({
      id: f.method + "/" + f.ruleId,
      outcome: f.outcome,
      coverage: f.coverage?.checks ?? 1,
    }));
  for (const rule of ["FC01", "FC02", "FC03", "WR02"])
    assert.ok(
      checks.some(({ id }) => id === "browser/" + rule),
      "Missing browser check " + rule,
    );
  checks.push({
    id: "model/FC01",
    outcome: model.outcome,
    coverage: model.coverage?.transitions ?? 0,
  });
  const evidence: RepairEvidence = {
    ...identity,
    protectedRevision: protectedRevision(build, policyRevision),
    checks,
    calibration: { ...identity, observations: Array.from(observed.values()) },
  };
  return { evidence, witness, certificate, model, findings, build };
}
