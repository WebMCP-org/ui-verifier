import { htmlExamples, type MarkupFile } from "./html-examples.ts";
import { checkHtml } from "../markup/html.ts";
import type { ElementContract } from "../markup/manifest.ts";
import type { Finding } from "../policy/report.ts";
import type { Story } from "../health/inventory.ts";

export type { MarkupFile };

interface MarkupOptions {
  contracts: ElementContract[];
  tokens?: string[];
  stories?: readonly Story[];
  include?: (text: string) => boolean;
  tag?: string;
}

interface Owner {
  /** A story is a place to inspect the example, never a browser pass. */
  story?: Pick<Story, "book" | "id">;
}

interface Unverified extends Owner {
  subject: string;
  line: number;
  reason: string;
}

interface Failure extends Finding, Owner {
  outcome: "fail";
  source: { line: number; column: number };
}

export interface MarkupReport {
  elements: number;
  tokens: number;
  /** Counts partition examples by static coverage, independent of pass or fail. */
  coverage: { complete: number; partial: number; skipped: number };
  unknown: Unverified[];
  findings: Failure[];
}

function ownerAt(stories: readonly Story[], line: number) {
  const owners = stories.filter((s) => s.line <= line && s.endLine >= line);
  const [owner] = owners;
  if (owner && owners.length === 1) return { book: owner.book, id: owner.id };
}

/** Keep every diagnostic at its source location. Several unknowns on one
 * example count as one partial check, even if a literal part also failed. */
export function checkMarkup(
  files: Iterable<MarkupFile>,
  { contracts, tokens = [], stories = [], include = () => true, tag = "html" }: MarkupOptions,
): MarkupReport {
  const coverage = { complete: 0, partial: 0, skipped: 0 };
  const findings: Failure[] = [];
  const unknown: Unverified[] = [];
  const byFile = Map.groupBy(stories, (s) => s.path);
  for (const file of files) {
    const subject = file.path;
    const owners = byFile.get(subject) ?? [];
    for (const { offset, html } of htmlExamples(file, include, tag)) {
      const prefix = file.text.slice(0, offset);
      const firstLine = prefix.split("\n").length;
      if (html === null) {
        coverage.skipped++;
        unknown.push({
          subject,
          line: firstLine,
          reason: "Template interpolation",
          story: ownerAt(owners, firstLine),
        });
        continue;
      }
      const observations = checkHtml(html, { subject, contracts, tokens });
      const partial = observations.some((finding) => finding.outcome === "unknown");
      coverage[partial ? "partial" : "complete"]++;
      for (const finding of observations) {
        if (finding.outcome !== "unknown" && finding.outcome !== "fail") continue;
        const position = finding.source ?? { line: 1, column: 1 };
        const line = firstLine + position.line - 1;
        const story = ownerAt(owners, line);
        if (finding.outcome === "unknown") {
          unknown.push({ subject, line, reason: finding.reason ?? finding.summary, story });
          continue;
        }
        const column =
          position.column + (position.line === 1 ? offset - prefix.lastIndexOf("\n") - 1 : 0);
        findings.push({ ...finding, outcome: "fail", story, source: { line, column } });
      }
    }
  }
  return { elements: contracts.length, tokens: tokens.length, coverage, unknown, findings };
}
