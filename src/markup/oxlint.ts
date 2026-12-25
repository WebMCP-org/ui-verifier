import { isCount, isRecord, records } from "../json.ts";
import type { Finding } from "../policy/report.ts";

function spanOf(labels: unknown) {
  if (labels === undefined) return;
  if (!records(labels)) throw new Error("Expected Oxlint diagnostic labels.");
  const span = labels[0]?.span;
  if (span === undefined) return;
  if (
    !isRecord(span) ||
    !isCount(span.line) ||
    !isCount(span.column) ||
    !isCount(span.offset) ||
    !isCount(span.length)
  )
    throw new Error("Expected an Oxlint diagnostic position.");
  return { line: span.line, column: span.column, offset: span.offset, length: span.length };
}

/** Reuse the linter's evidence. Messages and source excerpts can contain user values. */
export function importOxlint(
  json: string,
  normalize = (path: string) => path.replaceAll("\\", "/"),
): Finding[] {
  const value: unknown = JSON.parse(json);
  if (!isRecord(value) || !records(value.diagnostics))
    throw new Error("Expected Oxlint JSON diagnostics.");
  const findings = new Map<string, Finding>();
  for (const entry of value.diagnostics) {
    const code = entry.code ?? "parse";
    if (
      typeof entry.filename !== "string" ||
      typeof entry.severity !== "string" ||
      typeof code !== "string"
    )
      throw new Error("Expected an Oxlint diagnostic with a filename and severity.");
    const subject = normalize(entry.filename);
    const span = spanOf(entry.labels);
    const key = JSON.stringify([
      subject,
      code,
      span?.offset,
      span?.length,
      span?.line,
      span?.column,
    ]);
    findings.set(key, {
      ruleId: "oxlint",
      scope: "imported diagnostics",
      method: "source",
      subject,
      outcome: "fail",
      summary: "Oxlint reported " + code + ". Inspect the original diagnostic.",
      ...(span && { source: { line: span.line, column: span.column } }),
      witness: { origin: "oxlint", code, severity: entry.severity },
    });
  }
  return [...findings.values()];
}
