import { exitCode, type Report, type Verdict } from "../policy/report.ts";

/**
 * One row per rule, version and evidence method in a single scenario. The
 * denominator is distinct stories that returned evidence for that check.
 * Unknowns and failures can overlap. A pass requires complete observations.
 */
export function summarizeStories(
  reports: readonly Report[],
  elements: Record<string, readonly string[]> = {},
) {
  if (!reports.length) throw new Error("No stories in this sample.");
  const ids = new Set<string>();
  for (const run of reports) {
    if (ids.has(run.storyId)) throw new Error("Duplicate story in sample: " + run.storyId);
    ids.add(run.storyId);
  }

  const findings = reports.flatMap((run) => run.findings);
  const observations = reports.flatMap(({ storyId, findings }) =>
    findings.map(({ ruleId, ruleVersion, method, outcome }) => ({
      storyId,
      ruleId,
      ruleVersion,
      method,
      outcome,
    })),
  );
  const groups = Map.groupBy(observations, (f) =>
    JSON.stringify([f.ruleId, f.ruleVersion, f.method]),
  );
  const rules = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, items]) => {
      const [first] = items;
      if (!first) throw new Error("Cannot summarize an empty observation group.");
      const { ruleId, ruleVersion, method } = first;
      const counts = {
        ruleId,
        ruleVersion,
        method,
        targets: 0,
        eligible: 0,
        checked: 0,
        passed: 0,
        failed: 0,
        unknown: 0,
        errors: 0,
        excluded: 0,
      };
      for (const rows of Map.groupBy(items, (item) => item.storyId).values()) {
        const outcomes = new Set(rows.map((f) => f.outcome));
        counts.targets++;
        outcomes.delete("not_applicable");
        if (!outcomes.size) {
          counts.excluded++;
          continue;
        }
        counts.eligible++;
        if (outcomes.has("pass") || outcomes.has("fail")) counts.checked++;
        if (outcomes.has("pass") && outcomes.size === 1) counts.passed++;
        if (outcomes.has("fail")) counts.failed++;
        if (outcomes.has("unknown")) counts.unknown++;
        if (outcomes.has("error")) counts.errors++;
      }
      return counts;
    });

  // Use the manifest from the same build. A failing instance must remain
  // visible even when another story mounted that tag successfully.
  const tags = Object.keys(elements).sort();
  const slots = tags.flatMap((tag) =>
    [...new Set(elements[tag])].sort().map((name) => tag + "/" + name),
  );
  const seen = new Set(
    findings.flatMap((f) => {
      if (
        f.ruleId !== "SH01" ||
        f.method !== "browser" ||
        (f.outcome !== "pass" && f.outcome !== "unknown") ||
        !Array.isArray(f.witness?.seen)
      )
        return [];
      return f.witness.seen.map((name) => f.subject + "/" + name);
    }),
  );
  const missing = slots.filter((slot) => !seen.has(slot));
  const registration = Map.groupBy(
    findings.filter((f) => f.ruleId === "registration" && f.method === "browser"),
    (f) => f.subject,
  );
  const unobserved = tags.filter(
    (tag) => !registration.get(tag)?.some((f) => f.outcome === "pass" || f.outcome === "fail"),
  );
  const failed = tags.filter((tag) => registration.get(tag)?.some((f) => f.outcome === "fail"));

  const affected = (outcome: Verdict["outcome"]) =>
    reports.filter((run) => run.findings.some((f) => f.outcome === outcome)).length;
  return {
    stories: ids.size,
    ...(tags.length && {
      slots: {
        declared: slots.length,
        observed: slots.length - missing.length,
        unobserved: missing,
      },
      elements: {
        declared: tags.length,
        observed: tags.length - unobserved.length,
        unobserved,
        failed,
      },
    }),
    records: findings.length,
    failed: affected("fail"),
    errors: affected("error"),
    unknown: affected("unknown"),
    blocked: reports.filter((run) => exitCode(run.findings) !== 0).length,
    exitCode: exitCode(findings),
    rules,
  };
}
