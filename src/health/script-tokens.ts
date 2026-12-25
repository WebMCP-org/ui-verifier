import ts from "typescript";
import { variableReferences } from "../markup/css.ts";

/** Read literal property names only at known argument positions. A property
 * name supplied to setProperty, for example, is a write, not a reference. */
function readName(value: ts.Expression, report: (name: string) => void) {
  if (ts.isStringLiteralLike(value)) {
    if (value.text.startsWith("--")) report(value.text);
  } else if (ts.isConditionalExpression(value)) {
    readName(value.whenTrue, report);
    readName(value.whenFalse, report);
  } else if (
    ts.isParenthesizedExpression(value) ||
    ts.isAsExpression(value) ||
    ts.isSatisfiesExpression(value)
  ) {
    readName(value.expression, report);
  }
}

export function scriptTokenReads(
  source: ts.SourceFile,
  readers: ReadonlyMap<string, number> | undefined,
  report: (name: string) => void,
) {
  function visit(node: ts.Node) {
    // Static css templates are parsed separately as stylesheets.
    if (ts.isTypeNode(node) || ts.isTaggedTemplateExpression(node)) return;
    if (ts.isPropertyAssignment(node)) {
      visit(node.initializer);
      return;
    }
    if (ts.isStringLiteralLike(node) && node.text.includes("--")) {
      for (const { name } of variableReferences(node.text)) if (name) report(name);
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const index = ts.isIdentifier(callee)
        ? readers?.get(callee.text)
        : ts.isPropertyAccessExpression(callee) && callee.name.text === "getPropertyValue"
          ? 0
          : undefined;
      const value = index === undefined ? undefined : node.arguments[index];
      if (value) readName(value, report);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
