import { checkActionTrace, type ActionObservation, type ActionPlan } from "../behavior/actions.ts";
import {
  checkDetails,
  detailObservations,
  type DetailObservation,
  type DetailPlan,
} from "../behavior/details.ts";
import { checkEditor, type EditorTrace } from "../behavior/editor.ts";
import { checkProgress, type ProgressPlan, type ProgressTrace } from "../behavior/progress.ts";
import {
  captureCheckpoint,
  checkCheckpoint,
  contractRevision,
  type Checkpoint,
} from "../composition/checkpoint.ts";
import type { RenderedComposition } from "../composition/dom.ts";
import { checkComposition } from "../composition/placement.ts";
import { isRecord } from "../json.ts";
import {
  checkRegion,
  regionObservation,
  type RegionPlan,
  type RegionObservation,
} from "../performance/region.ts";
import type { Finding } from "../policy/report.ts";
import type { Completion } from "./completion.ts";

export { trackEditor } from "../behavior/editor.ts";
export { trackCommits } from "../performance/region.ts";

type ProgressStep = { name: string; kind: "progress" } & ProgressPlan;
type DetailStep = { name: string; kind: "details" } & DetailPlan;
type RegionStep = { name: string; kind: "render" } & RegionPlan;
type CompositionStep = { name: string; kind: "composition"; contract: RenderedComposition };
type EditorStep = { name: string; kind: "editor" };
type ActionStep = { name: string; kind: "action" } & ActionPlan;

/** Shared by the target in main.ts and the story. Names are reviewed replay instructions. */
export type ScreenStep =
  | ProgressStep
  | EditorStep
  | ActionStep
  | DetailStep
  | RegionStep
  | CompositionStep;

/** The preview binds the declaration to the observations collected by play. */
export type ConfiguredStep = ScreenStep & { contractRevision?: string };

const reporter = "ui-verifier/screen";
const version = 1;

interface Reporting {
  addReport(report: {
    type: string;
    version: number;
    status: "passed" | "warning";
    result: unknown;
  }): void | Promise<void>;
}

const flag = (value: unknown) => (typeof value === "boolean" ? value : undefined);

// Project twice. Never send raw input over Storybook's channel, and never
// accept a verdict or a replacement plan from an event.
function evaluate(step: ScreenStep, raw: unknown, commitLimit?: number) {
  const value = isRecord(raw) ? raw : {};
  switch (step.kind) {
    case "composition":
      return checkCheckpoint(step.name, step.contract, raw);
    case "progress": {
      const before = isRecord(value.whileHeld) ? value.whileHeld : {};
      const after = isRecord(value.afterRelease) ? value.afterRelease : {};
      const data: ProgressTrace = {
        whileHeld: {
          held: flag(before.held),
          started: flag(before.started),
          available: flag(before.available),
        },
        afterRelease: {
          settled: flag(after.settled),
          started: flag(after.started),
          available: flag(after.available),
        },
      };
      return { data, finding: checkProgress(step.name, step, data, "browser") };
    }
    case "details": {
      const data = detailObservations(step, raw);
      return { data, finding: checkDetails(step.name, step, data, "browser") };
    }
    case "render": {
      const data = regionObservation(step, raw);
      const plan =
        commitLimit === undefined
          ? step
          : { ...step, maxCommits: Math.min(step.maxCommits, Math.floor(commitLimit)) };
      return { data, finding: checkRegion(step.name, plan, data) };
    }
    case "editor": {
      const data: EditorTrace = {
        ready: flag(value.ready),
        changed: flag(value.changed),
        sameEditor: flag(value.sameEditor),
        focused: flag(value.focused),
        sameDraft: flag(value.sameDraft),
        sameSelection: flag(value.sameSelection),
      };
      return { data, finding: checkEditor(step.name, data, "browser") };
    }
    case "action": {
      const record = (id: unknown) =>
        typeof id === "string" && step.records.includes(id) ? id : "";
      const data: ActionObservation[] = Array.isArray(raw)
        ? Array.from(raw, (item: unknown) => {
            if (!isRecord(item)) return {};
            return {
              displayed: record(item.displayed),
              effects: Array.isArray(item.effects) ? Array.from(item.effects, record) : undefined,
            };
          })
        : [];
      return { data, finding: checkActionTrace(step.name, step, data, "browser") };
    }
  }
}

export function recordStep(
  reporting: Reporting,
  step: ProgressStep,
  observation: ProgressTrace,
): Promise<Finding>;
export function recordStep(
  reporting: Reporting,
  step: DetailStep,
  observation: readonly DetailObservation[],
): Promise<Finding>;
export function recordStep(
  reporting: Reporting,
  step: CompositionStep,
  observation: Checkpoint,
): Promise<Finding>;
export function recordStep(
  reporting: Reporting,
  step: RegionStep,
  observation: RegionObservation,
): Promise<Finding>;
export function recordStep(
  reporting: Reporting,
  step: EditorStep,
  observation: EditorTrace,
): Promise<Finding>;
export function recordStep(
  reporting: Reporting,
  step: ActionStep,
  observation: readonly ActionObservation[],
): Promise<Finding>;
/** Record the measurements on this play invocation. The effective verifier
 * policy decides severity. A host runner can also assert the returned outcome. */
export async function recordStep(reporting: Reporting, step: ScreenStep, observation: unknown) {
  const sample =
    step.kind === "composition" ? captureCheckpoint(step.contract, observation) : observation;
  const { data, finding } = evaluate(step, sample);
  const binding =
    step.kind === "composition" ? { revision: await contractRevision(step.contract) } : {};
  await reporting.addReport({
    type: reporter,
    version,
    status: finding.outcome === "pass" ? "passed" : "warning",
    result: { name: step.name, kind: step.kind, data, ...binding },
  });
  return finding;
}

export function validateScreen(steps: readonly ScreenStep[]) {
  const names = new Set<string>();
  const plan = [];
  if (!Array.isArray(steps) || !steps.length) throw new Error("Declare at least one screen step.");
  for (const step of steps) {
    if (
      typeof step?.name !== "string" ||
      !step.name.trim() ||
      step.name.trim() !== step.name ||
      names.has(step.name) ||
      !["progress", "editor", "action", "details", "render", "composition"].includes(step.kind)
    )
      throw new Error("Declare distinct screen step names and a supported kind.");
    names.add(step.name);
    if (
      step.kind === "progress" &&
      (typeof step.held !== "string" || typeof step.independent !== "string")
    )
      throw new Error("Declare the held and independent operations.");
    if (
      step.kind === "composition" &&
      step.contract?.scope !== undefined &&
      !["canvas", "document"].includes(step.contract.scope)
    )
      throw new Error("Choose canvas or document scope for the composition.");
    const finding =
      step.kind === "composition"
        ? checkComposition(step.name, step.contract, [], step.contract?.facts)
        : evaluate(step, undefined).finding;
    if (finding.outcome === "error")
      throw new Error(finding.summary + (finding.reason ? " " + finding.reason : ""));
    plan.push({ name: step.name, rule: finding.ruleId });
  }
  return plan;
}

/** Every named step owes its own evidence, even when a sibling passed the same rule. */
export function screenEvidence(
  steps: readonly ConfiguredStep[],
  reports: Completion["reporters"],
  played: boolean,
  commitLimit?: number,
): Finding[] {
  const samples = (reports ?? []).filter((item) => item.type === reporter);
  return steps.map((step): Finding => {
    const matches = samples.filter(
      (item) => isRecord(item.result) && item.result.name === step.name,
    );
    const [entry] = matches;
    const result = entry?.result;
    const valid =
      played &&
      matches.length === 1 &&
      entry?.version === version &&
      isRecord(result) &&
      result.kind === step.kind &&
      (step.kind !== "composition" ||
        (!!step.contractRevision && result.revision === step.contractRevision));
    const { finding } = evaluate(step, valid ? result.data : undefined, commitLimit);
    const evidence = { ...finding, screenStep: true } as const;
    if (matches.length > 1)
      return {
        ...evidence,
        outcome: "error",
        summary: "Multiple observations for one screen step.",
        reason: "Record this step once. Give repeated actions distinct step names.",
      };
    if (!valid)
      return {
        ...evidence,
        outcome: "unknown",
        summary: "Required screen step was not observed.",
        reason:
          step.kind === "composition"
            ? "Run play and share the same composition contract between the story and the target."
            : "Run play and record the named step with the configured kind and current reporter.",
      };
    return evidence;
  });
}
