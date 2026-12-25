import { isCount, isRecord, isStringList, records } from "../json.ts";
import type { HealthReport } from "../health/report.ts";

function inventory(value: unknown) {
  if (!isRecord(value) || !records(value.stories) || !isStringList(value.unsupported)) return false;
  if (!Array.isArray(value.duplicates) || !value.duplicates.every(isStringList)) return false;
  const { inline } = value;
  return (
    value.stories.every((s) =>
      [s.id, s.book, s.name, s.title, s.path, s.owner].every((field) => typeof field === "string"),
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
    (value.scope === undefined || typeof value.scope === "string") &&
    records(value.findings) &&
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
    value.platform.every((run) => records(run.checks)) &&
    isStringList(value.problems)
  );
}

/** Check the collections consumed by each tab before replacing a working
 * snapshot. Hosts validate their own report extensions separately. */
export function hasCollections(value: unknown): value is HealthReport {
  return (
    isRecord(value) &&
    value.schemaVersion === 1 &&
    typeof value.revision === "string" &&
    !!value.revision.trim() &&
    typeof value.collectedAt === "string" &&
    Number.isFinite(Date.parse(value.collectedAt)) &&
    inventory(value.inventory) &&
    styles(value.styles) &&
    verification(value.verification) &&
    (value.layout === undefined || layout(value.layout)) &&
    (value.markup == null || markup(value.markup)) &&
    isRecord(value.behavior) &&
    records(value.behavior.suites) &&
    value.behavior.suites.every((s) => records(s.results)) &&
    records(value.behavior.totals)
  );
}
