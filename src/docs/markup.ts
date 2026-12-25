import ts from "typescript";
import { checkHtml } from "../markup/html.ts";
import { type ElementContract } from "../markup/manifest.ts";
import type { Finding } from "../policy/report.ts";
import type { Story } from "../health/inventory.ts";

interface Unverified {
  subject: string;
  line: number;
  reason: string;
  storyId?: string;
}

export interface MarkupFile {
  path: string;
  text: string;
  format: "markdown" | "jsdoc" | "template" | "html";
}

/** Check literal examples at their source locations. An interpolated
 * template needs a browser check, even when its static parts look valid. */
export function checkMarkup(
  files: Iterable<MarkupFile>,
  {
    contracts,
    tokens = [],
    stories = [],
    include = () => true,
    tag = "html",
  }: {
    contracts: ElementContract[];
    tokens?: string[];
    stories?: readonly Story[];
    include?: (text: string) => boolean;
    tag?: string;
  },
) {
  const unknown: Unverified[] = [];
  const findings: Finding[] = [];
  const result = {
    elements: contracts.length,
    tokens: tokens.length,
    templates: 0,
    checked: 0,
    incomplete: 0,
    unknown,
    findings,
  };
  function sample(subject: string, source: string, offset: number, html: string | null) {
    const prefix = source.slice(0, offset),
      line = prefix.split("\n").length;
    result.templates++;
    const priorUnknown = result.unknown.length;
    const incomplete = (reason: string, sourceLine = line) => {
      if (result.unknown.length === priorUnknown) result.incomplete++;
      const owners = stories.filter(
        (s) => s.path === subject && s.line <= line && s.endLine >= line,
      );
      const storyId = owners.length === 1 ? owners[0]?.id : undefined;
      result.unknown.push({ subject, line: sourceLine, reason, storyId });
    };
    if (html == null) {
      incomplete("Template interpolation");
      return;
    }
    result.checked++;
    for (const finding of checkHtml(html, { subject, contracts, tokens })) {
      if (finding.outcome === "unknown") {
        incomplete(finding.reason ?? finding.summary, line + (finding.source?.line ?? 1) - 1);
        continue;
      }
      if (finding.outcome !== "fail") continue;
      const position = finding.source ?? { line: 1, column: 1 };
      result.findings.push({
        ...finding,
        source: {
          line: line + position.line - 1,
          column:
            position.column + (position.line === 1 ? offset - prefix.lastIndexOf("\n") - 1 : 0),
        },
      });
    }
  }

  for (const { path: file, text: code, format } of files) {
    if (!include(code)) continue;
    if (format === "html") sample(file, code, 0, code);
    if (format === "markdown" || format === "jsdoc") {
      const fence =
        format === "markdown"
          ? /^(\x60{3}html[ \t]*\r?\n)([\s\S]*?)^\x60{3}[ \t]*\r?$/gm
          : /^([ \t]*\* +\x60{3}html[ \t]*\r?\n)([\s\S]*?)^[ \t]*\* +\x60{3}[ \t]*\r?$/gm;
      for (const match of code.matchAll(fence)) {
        const [, opening, body] = match;
        if (!opening || body === undefined) throw new Error("Missing HTML example capture.");
        if (!include(body) || (format === "jsdoc" && body.includes("*/"))) continue;
        // Preserve comment width so diagnostics refer to the author's columns.
        const html = format === "jsdoc" ? body.replace(/^([ \t]*)\*/gm, "$1 ") : body;
        sample(file, code, match.index + opening.length, html);
      }
    }

    if (format !== "template") continue;
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    function inspect(node: ts.Node) {
      if (
        ts.isTaggedTemplateExpression(node) &&
        node.tag.getText(source) === tag &&
        include(node.template.getText(source))
      ) {
        const { template } = node;
        sample(
          file,
          code,
          template.getStart(source) + 1,
          ts.isNoSubstitutionTemplateLiteral(template) ? template.text : null,
        );
      }
      ts.forEachChild(node, inspect);
    }
    inspect(source);
  }
  return result;
}
