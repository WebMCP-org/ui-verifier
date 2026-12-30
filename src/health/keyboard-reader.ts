import { readFileSync } from "node:fs";
import { isCount, isRecord, records } from "../json.ts";
import { exitCode, isReport, type Report } from "../policy/report.ts";
import { outcomes } from "../policy/shape.ts";
import { validKeyboardEvidence, type KeyboardEvidence, type KeyboardIssue } from "./keyboard.ts";

function settings({
  width,
  height,
  theme,
  browser,
  settleMs,
  key,
  escape,
  selection,
  fixedTime,
  selector,
  play,
}: Report["environment"]) {
  return {
    width,
    height,
    theme,
    browser,
    settleMs,
    key,
    escape,
    selection,
    fixedTime,
    selector,
    play,
  };
}

/** Copy only the fields used by Health. Raw runs contain a full policy per
 * story. Keep positions for replays and model a blocked story separately. */
function story({ storyId: id, environment, findings }: Report) {
  const { controls, checked, skipped, stage, play } = environment;
  // A failed discovery can report an error without a settled preview.
  if (stage === "unconfirmed") {
    if (controls !== 0 || findings[0]?.outcome !== "error") return;
  } else if (
    play === "requested" ? stage !== "played" && stage !== "rendered" : stage !== "initial"
  )
    return;
  if (
    !isCount(checked) ||
    !isCount(skipped) ||
    !isCount(controls) ||
    checked + skipped !== controls ||
    !findings.length
  )
    return;
  let passed = 0;
  const issues: KeyboardIssue[] = [];
  const positions = new Set<number>();
  for (const finding of findings) {
    const { ruleId, method, outcome, summary, coverage, witness } = finding;
    if (
      ruleId !== "AX07" ||
      method !== "browser" ||
      finding.exception ||
      finding.severity !== "error"
    )
      return;
    if (coverage) {
      const { position, available } = coverage;
      if (
        available !== controls ||
        !isCount(position) ||
        !position ||
        position > controls ||
        positions.has(position) ||
        outcome === "not_applicable"
      )
        return;
      positions.add(position);
    } else if (findings.length !== 1 || outcome === "pass" || outcome === "fail") return;
    if (outcome === "pass") passed++;
    else if (outcome !== "not_applicable")
      issues.push({
        outcome,
        summary,
        ...(coverage && { position: coverage.position }),
        ...(witness?.clickBeforeKey === true && { clickBeforeKey: true }),
        ...(witness?.tooltipDismissed === true && { tooltipDismissed: true }),
      });
  }
  if (positions.size !== checked) return;
  return { id, controls, passed, skipped, issues };
}

export function readKeyboard(
  file: string,
  revision: string,
  inventory: Set<string>,
): KeyboardEvidence {
  const invalid = { unavailable: "invalid" } as const;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return isRecord(error) && error.code === "ENOENT" ? { unavailable: "missing" } : invalid;
  }
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== 1 ||
    !records(raw.reports) ||
    !isRecord(raw.counts) ||
    typeof raw.revision !== "string" ||
    !raw.revision.trim() ||
    typeof raw.book !== "string" ||
    !raw.book ||
    raw.book.includes("/")
  )
    return invalid;
  if (raw.revision !== revision) return { unavailable: "older" };
  const first = raw.reports[0];
  if (!isReport(first)) return invalid;
  const scenario = settings(first.environment);
  const identity = JSON.stringify(scenario);
  const stories = [];
  const findings: Report["findings"] = [];
  const counts = { pass: 0, fail: 0, unknown: 0, error: 0, not_applicable: 0 };
  let controls = 0,
    skipped = 0;
  for (const run of raw.reports) {
    if (
      !isReport(run) ||
      run.policyRevision !== first.policyRevision ||
      JSON.stringify(settings(run.environment)) !== identity
    )
      return invalid;
    const row = story(run);
    if (!row) return invalid;
    controls += row.controls;
    skipped += row.skipped;
    for (const finding of run.findings) {
      counts[finding.outcome]++;
      findings.push(finding);
    }
    stories.push(row);
  }
  if (raw.controls !== controls || raw.skipped !== skipped || raw.checked !== controls - skipped)
    return invalid;
  const reported = raw.counts;
  if (
    outcomes.some((outcome) => reported[outcome] !== counts[outcome]) ||
    raw.exitCode !== exitCode(findings)
  )
    return invalid;
  const candidate = [{ ...scenario, book: raw.book, revision, stories }];
  return validKeyboardEvidence(candidate, revision, inventory) ? candidate[0]! : invalid;
}
