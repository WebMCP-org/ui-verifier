import { isCount, isMember, isRecord, isStringList, records } from "../json.ts";
import { validSteps, validPlan } from "../health/screens.ts";
import { validCalibration, validComparison } from "./experiments.ts";
import { validKeyboardEvidence } from "../health/keyboard.ts";
import { validStoryRuns } from "../health/story-tests.ts";
import type { HealthReport } from "../health/report.ts";

function inventory(value: unknown): value is { stories: { book: string; id: string }[] } {
  if (!isRecord(value) || !records(value.stories) || !isStringList(value.unsupported)) return false;
  if (!Array.isArray(value.duplicates) || !value.duplicates.every(isStringList)) return false;
  const { inline } = value;
  return (
    value.stories.every(
      (s) =>
        typeof s.play === "boolean" &&
        (s.component === undefined ||
          (isRecord(s.component) &&
            typeof s.component.name === "string" &&
            (s.component.kind === "literal" ||
              (s.component.kind === "import" && typeof s.component.module === "string")))) &&
        [s.id, s.book, s.name, s.title, s.path, s.owner].every(
          (field) => typeof field === "string",
        ),
    ) &&
    isRecord(inline) &&
    isCount(inline.checked) &&
    records(inline.repeated) &&
    inline.repeated.every(
      (row) =>
        typeof row.value === "string" &&
        records(row.hits) &&
        row.hits.length >= 2 &&
        row.hits.every(
          (hit) =>
            typeof hit.path === "string" && typeof hit.selector === "string" && isCount(hit.line),
        ),
    )
  );
}

function styles(value: unknown) {
  return (
    isRecord(value) &&
    records(value.tokens) &&
    value.tokens.every(
      (t) =>
        typeof t.name === "string" &&
        typeof t.path === "string" &&
        isCount(t.line) &&
        typeof t.value === "string" &&
        isCount(t.uses) &&
        isCount(t.files) &&
        isStringList(t.paths) &&
        t.paths.length === t.files &&
        t.uses >= t.files &&
        (t.uses === 0) === (t.files === 0) &&
        records(t.aliasSources) &&
        t.aliasSources.every(
          (alias) =>
            typeof alias.name === "string" &&
            typeof alias.path === "string" &&
            isCount(alias.line) &&
            typeof alias.reachable === "boolean",
        ) &&
        t.reachable === (t.files > 0 || t.aliasSources.some((alias) => alias.reachable)),
    ) &&
    records(value.packages) &&
    records(value.repeated) &&
    isStringList(value.recipeProperties) &&
    isStringList(value.sharedProperties) &&
    records(value.files) &&
    value.files.every((file) => records(file.custom)) &&
    records(value.literals) &&
    value.literals.every((row) => records(row.hits) && isStringList(row.candidates))
  );
}

function layout(value: unknown) {
  return (
    isRecord(value) &&
    isCount(value.files) &&
    isStringList(value.paths) &&
    value.paths.length === value.files &&
    (value.scope === undefined || typeof value.scope === "string") &&
    records(value.findings) &&
    new Set(value.findings.map((f) => f.file)).size <= value.files &&
    value.findings.every(
      (f) =>
        typeof f.file === "string" &&
        typeof f.rule === "string" &&
        typeof f.message === "string" &&
        typeof f.excerpt === "string" &&
        isCount(f.line) &&
        (f.severity === "violation" || f.severity === "review"),
    )
  );
}

function hasLocation(entry: Record<string, unknown>) {
  const { subject, story } = entry;
  return (
    typeof subject === "string" &&
    (story === undefined ||
      (isRecord(story) && typeof story.id === "string" && typeof story.book === "string"))
  );
}

function markup(value: unknown) {
  if (!isRecord(value) || !isRecord(value.coverage)) return false;
  const {
    coverage: { complete, partial, skipped },
    findings,
    unknown,
  } = value;
  return (
    isCount(value.elements) &&
    isCount(value.tokens) &&
    isCount(complete) &&
    isCount(partial) &&
    isCount(skipped) &&
    records(findings) &&
    findings.every(
      (f) =>
        hasLocation(f) &&
        f.outcome === "fail" &&
        typeof f.summary === "string" &&
        isRecord(f.source) &&
        isCount(f.source.line) &&
        f.source.line > 0 &&
        isCount(f.source.column) &&
        f.source.column > 0,
    ) &&
    records(unknown) &&
    unknown.length >= partial + skipped &&
    (partial > 0 || unknown.length === skipped) &&
    unknown.every(
      (entry) =>
        hasLocation(entry) &&
        isCount(entry.line) &&
        entry.line > 0 &&
        typeof entry.reason === "string",
    )
  );
}

function structure(sample: Record<string, unknown>) {
  const { viewport, groups } = sample;
  return (
    typeof sample.engine === "string" &&
    isCount(sample.checked) &&
    isRecord(viewport) &&
    isCount(viewport.width) &&
    isCount(viewport.height) &&
    [sample.skipped, sample.pageErrors, sample.setupErrors].every(isStringList) &&
    records(groups) &&
    groups.every(
      (group) =>
        records(group.variants) && group.variants.every((variant) => isStringList(variant.stories)),
    )
  );
}

function verification(value: unknown) {
  return (
    isRecord(value) &&
    isRecord(value.matches) &&
    records(value.matches.groups) &&
    value.matches.groups.every((g) => isStringList(g.stories)) &&
    records(value.structure) &&
    value.structure.every(structure) &&
    records(value.samples) &&
    value.samples.every(
      (s) =>
        (s.screenSteps === undefined || validSteps(s.screenSteps)) &&
        records(s.issues) &&
        s.issues.every(
          (i) =>
            typeof i.summary === "string" &&
            typeof i.id === "string" &&
            (i.contexts === undefined || records(i.contexts)),
        ) &&
        isCount(s.width) &&
        isRecord(s.summary) &&
        isCount(s.summary.stories),
    ) &&
    records(value.platform) &&
    value.platform.every(
      (run) =>
        (run.durationMs === undefined || isCount(run.durationMs)) &&
        records(run.checks) &&
        run.checks.every(
          (c) =>
            isMember(["pass", "fail", "error", "unknown"], c.outcome) &&
            typeof c.browser === "string" &&
            typeof c.suite === "string" &&
            (c.label === undefined || typeof c.label === "string") &&
            (c.reason === undefined || typeof c.reason === "string"),
        ),
    ) &&
    isStringList(value.problems)
  );
}

/** Check the collections consumed by each tab before replacing a working
 * snapshot. Hosts validate their own report extensions separately. */
export function hasCollections(value: unknown): value is HealthReport {
  return (
    isRecord(value) &&
    value.schemaVersion === 2 &&
    typeof value.revision === "string" &&
    !!value.revision.trim() &&
    typeof value.collectedAt === "string" &&
    Number.isFinite(Date.parse(value.collectedAt)) &&
    inventory(value.inventory) &&
    (value.keyboard === undefined ||
      validKeyboardEvidence(
        value.keyboard,
        value.revision,
        new Set(value.inventory.stories.map(({ book, id }) => book + "/" + id)),
      )) &&
    (value.screenPlan === undefined || validPlan(value.screenPlan)) &&
    (value.calibration === undefined || validCalibration(value.calibration)) &&
    (value.comparison === undefined || validComparison(value.comparison)) &&
    (value.storyRuns === undefined || validStoryRuns(value.storyRuns, value.revision)) &&
    styles(value.styles) &&
    verification(value.verification) &&
    (value.layout === undefined || layout(value.layout)) &&
    (value.markup == null || markup(value.markup)) &&
    isRecord(value.behavior) &&
    records(value.behavior.suites) &&
    value.behavior.suites.every(
      (s) =>
        typeof s.name === "string" &&
        typeof s.suite === "string" &&
        records(s.results) &&
        s.results.every(
          (r) =>
            typeof r.browser === "string" &&
            typeof r.engine === "string" &&
            (r.durationMs === undefined || isCount(r.durationMs)) &&
            isMember(["Older", "Missing", "Passed", "Failed", "Unknown", "Error"], r.state),
        ),
    ) &&
    isCount(value.behavior.passed) &&
    records(value.behavior.totals) &&
    value.behavior.totals.every((t) => isCount(t.passed) && isCount(t.failed) && isCount(t.open))
  );
}
