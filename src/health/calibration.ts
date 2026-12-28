import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isCount, isMember, isRecord, isStringList, records } from "../json.ts";
import {
  calibrate,
  type CalibrationPlan,
  type ControlObservation,
  type Verdict,
} from "../policy/calibration.ts";
import {
  calibratePairs,
  planPairs,
  type Pairing,
  type Edits,
  type PairObservation,
  type PairResult,
} from "../policy/pairs.ts";
import { outcomes } from "../policy/shape.ts";
import { named } from "../policy/readings.ts";
import type { Story } from "./inventory.ts";

interface Scenario {
  book: string;
  storyId: string;
  plan: CalibrationPlan;
  pairing?: { plan: Pairing };
  label?: string;
  labels?: Readonly<Record<string, string>>;
}
export interface CalibrationSource {
  file?: string;
  command?: string;
  scenarios: Readonly<Record<string, Scenario>>;
  /** Optional required inventory. Otherwise display the measured browsers. */
  engines?: readonly string[];
  /** Refuse a single-control run when the project requires pairs. */
  pairs?: boolean;
}
export interface CalibrationRow {
  id: string;
  label: string;
  book: string;
  storyId: string;
  surface: string;
  kind: "valid" | "defect" | "distinct" | "shared" | "competing" | "mixed";
  expected: string;
  results: { browser: string; verdict: Verdict | PairResult["verdict"]; detail: string }[];
}
export interface CalibrationHealth {
  status: "Complete" | "Failed" | "Incomplete" | "Unmeasured" | "Older build";
  command?: string;
  controls: CalibrationRow[];
  pairs: CalibrationRow[];
  excluded: { structural: number; overlap: number };
}

function checks(value: unknown): value is ControlObservation["checks"] {
  return (
    records(value) &&
    value.every(
      (item) =>
        named(item.id) &&
        isCount(item.coverage) &&
        isMember(outcomes, item.outcome) &&
        (item.code === undefined || named(item.code)),
    )
  );
}
function singles(value: unknown): value is ControlObservation[] {
  return (
    records(value) &&
    value.every(
      (row) =>
        named(row.id) &&
        checks(row.checks) &&
        (row.witness === undefined || typeof row.witness === "string") &&
        (row.error === undefined || typeof row.error === "string"),
    )
  );
}
const two = (v: unknown): v is Edits => isStringList(v) && v.length === 2;
function paired(value: unknown): value is PairObservation[] {
  return (
    records(value) &&
    value.every(
      (row) =>
        two(row.edits) &&
        (row.error === undefined || typeof row.error === "string") &&
        records(row.steps) &&
        row.steps.every(
          (step) =>
            two(step.applied) &&
            two(step.before) &&
            two(step.after) &&
            isStringList(step.restored) &&
            checks(step.checks),
        ),
    )
  );
}
function codes(items: readonly { id: string; code: string }[]) {
  return items.map((f) => f.id + " / " + f.code).join(", ") || "No failures";
}

function examples(scenarios: CalibrationSource["scenarios"], includePairs: boolean) {
  const controls: CalibrationRow[] = [],
    pairs: CalibrationRow[] = [];
  const excluded = { overlap: 0, structural: 0 };
  for (const [name, { book, storyId, label, labels, plan, pairing }] of Object.entries(scenarios)) {
    const base = { book, storyId, surface: label ?? name };
    for (const { id, failures } of plan.controls)
      controls.push({
        ...base,
        id: name + "/" + id,
        label: labels?.[id] ?? id,
        kind: failures.length ? "defect" : "valid",
        expected: codes(failures),
        results: [],
      });
    if (!includePairs) continue;
    if (!pairing) throw new Error("Missing pair plan.");
    const selection = planPairs(plan, pairing.plan);
    for (const item of selection.excluded) excluded[item.reason]++;
    for (const { edits, category, expected } of selection.included)
      pairs.push({
        ...base,
        id: name + "/" + edits.join("+"),
        label: edits.map((id) => labels?.[id] ?? id).join(" + "),
        kind: category,
        expected:
          expected.map((f) => f.id + " / " + f.codes.join(" or ")).join(", ") || "No failures",
        results: [],
      });
  }
  return { controls, pairs, excluded };
}

/** Only the public labels and regraded results leave this module. The fixture
 * edits, witnesses, browser messages and raw measurements stay in local files. */
export function readCalibration(
  folder: string,
  revision: string,
  stories: readonly Story[],
  source: CalibrationSource,
  browsers: Readonly<Record<string, string>>,
  problems: string[],
): CalibrationHealth {
  const { file = "calibration.json", command, scenarios } = source;
  const empty = { command, ...examples(scenarios, false) };
  const path = join(folder, file);
  if (!existsSync(path)) return { ...empty, status: "Unmeasured" };
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      !isRecord(data) ||
      data.schemaVersion !== 1 ||
      !isRecord(data.revisions) ||
      !isMember(["pass", "fail", "unknown"], data.outcome) ||
      typeof data.pairs !== "boolean" ||
      !isStringList(data.engines) ||
      !isRecord(data.versions) ||
      !records(data.results)
    )
      throw new Error("Invalid calibration report.");
    const { engines, versions, revisions, results } = data;
    const entries = Object.entries(scenarios);
    if (!entries.length || entries.some(([, s]) => !named(revisions[s.book])))
      throw new Error("Missing build.");
    if (entries.some(([, s]) => revisions[s.book] !== revision))
      return { ...empty, status: "Older build" };
    if (
      !engines.length ||
      new Set(engines).size !== engines.length ||
      !isDeepStrictEqual(Object.keys(versions).sort(), [...engines].sort()) ||
      engines.some(
        (id) =>
          !named(versions[id]) ||
          !(Object.keys(browsers).length
            ? Object.hasOwn(browsers, id)
            : ["chromium", "firefox", "webkit"].includes(id)),
      ) ||
      (source.engines && !isDeepStrictEqual([...source.engines].sort(), [...engines].sort())) ||
      (source.pairs && !data.pairs) ||
      results.length !== entries.length * engines.length
    )
      throw new Error("Calibration scope changed.");
    const report = examples(scenarios, data.pairs);
    const rows = new Map([...report.controls, ...report.pairs].map((row) => [row.id, row]));
    let incomplete = data.outcome === "unknown",
      failed = data.outcome === "fail";
    for (const engine of engines) {
      const browser =
        browsers[engine] ??
        { chromium: "Chromium", webkit: "WebKit", firefox: "Firefox" }[engine] ??
        engine;
      for (const [name, scenario] of entries) {
        const { plan, book, storyId, labels, pairing } = scenario;
        const matches = results.filter((row) => row.engine === engine && row.name === name);
        const [row] = matches;
        if (
          !row ||
          matches.length !== 1 ||
          row.book !== book ||
          row.storyId !== storyId ||
          !stories.some((story) => story.id === storyId && story.book === book) ||
          !isDeepStrictEqual(row.plan, plan) ||
          !singles(row.evidence)
        )
          throw new Error("Unexpected scenario or controls.");
        const single = calibrate(plan, row.evidence);
        incomplete ||= single.outcome === "unknown";
        failed ||= single.outcome === "fail";
        for (const item of single.controls)
          rows.get(name + "/" + item.id)?.results.push({
            browser,
            verdict: item.verdict,
            detail: item.reason ?? codes(item.observed),
          });
        if (!data.pairs && row.pairing === undefined) continue;
        if (
          !data.pairs ||
          !pairing ||
          !isRecord(row.pairing) ||
          !isDeepStrictEqual(row.pairing.plan, pairing.plan) ||
          !paired(row.pairing.evidence)
        )
          throw new Error("Missing or changed pair plan.");
        const checked = calibratePairs(plan, pairing.plan, row.evidence, row.pairing.evidence);
        incomplete ||= checked.outcome === "unknown";
        failed ||= checked.outcome === "fail";
        for (const item of checked.pairs) {
          const undo = item.replayed.map((id) => labels?.[id] ?? id).join(", ");
          const same = item.indistinguishableFrom;
          const sameLabel = same && (labels?.[same] ?? same);
          const detail =
            item.reason ??
            codes(item.observed) +
              (sameLabel ? ". Identical readings for “" + sameLabel + "” alone." : "") +
              (undo ? " The other defect surfaced after undoing “" + undo + "”." : "");
          rows
            .get(name + "/" + item.prediction.edits.join("+"))
            ?.results.push({ browser, verdict: item.verdict, detail });
        }
      }
    }
    if (incomplete || failed)
      problems.push(
        incomplete
          ? "Incomplete calibration. Replay the affected scenarios."
          : "Calibration failed. Review the affected controls.",
      );
    return {
      command,
      ...report,
      status: incomplete ? "Incomplete" : failed ? "Failed" : "Complete",
    };
  } catch {
    problems.push(
      "Missing or inconsistent calibration evidence. Replay calibration for this build.",
    );
    return { ...empty, status: "Incomplete" };
  }
}
