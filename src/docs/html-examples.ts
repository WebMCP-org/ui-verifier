import ts from "typescript";

export interface MarkupFile {
  path: string;
  text: string;
  format: "markdown" | "jsdoc" | "template" | "html";
}

interface Example {
  offset: number;
  /** Interpolated templates need a rendered observation. */
  html: string | null;
}

/** Extract source ranges without evaluating any of the example code. */
export function* htmlExamples(
  { path, text: code, format }: MarkupFile,
  include: (text: string) => boolean,
  tag: string,
): Generator<Example> {
  if (!include(code)) return;
  if (format === "html") {
    yield { offset: 0, html: code };
    return;
  }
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
      yield { offset: match.index + opening.length, html };
    }
    return;
  }
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const examples: Example[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isTaggedTemplateExpression(node) &&
      node.tag.getText(source) === tag &&
      include(node.template.getText(source))
    ) {
      const { template } = node;
      examples.push({
        offset: template.getStart(source) + 1,
        html: ts.isNoSubstitutionTemplateLiteral(template) ? template.text : null,
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  yield* examples;
}
