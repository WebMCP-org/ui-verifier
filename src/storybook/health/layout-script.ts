import ts from "typescript";
import { tokenize, TokenType } from "@csstools/css-tokenizer";
import type { Source } from "./source.ts";
import type { LayoutOptions, ReportLayout } from "./layout.ts";

const layoutKey =
  /^(?:(?:rowGap|columnGap|gap|flexBasis)|(?:padding|margin|inset)(?:Top|Right|Bottom|Left|(?:Block|Inline)(?:Start|End)?)?|(?:min|max)?(?:Width|Height|InlineSize|BlockSize)|gridTemplate(?:Rows|Columns)?)$/i;
function hasLiteral(node: ts.Expression) {
  if (ts.isNumericLiteral(node)) return Number(node.text) !== 0;
  if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))
    return Number(node.operand.text) !== 0;
  if (!ts.isStringLiteralLike(node)) return false;
  return tokenize({ css: node.text }).some(
    (p) => (p[0] === TokenType.Dimension || p[0] === TokenType.Percentage) && p[4].value !== 0,
  );
}
function inlineLayout(style: ts.ObjectLiteralExpression) {
  return style.properties.some(
    (p) =>
      ts.isPropertyAssignment(p) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
      layoutKey.test(p.name.text) &&
      hasLiteral(p.initializer),
  );
}

/** Inspect the attribute or variable that owns each literal. A single string
 * elsewhere in a component must never opt that component into a recipe. */
export function auditLayoutScript(file: Source, options: LayoutOptions, report: ReportLayout) {
  const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
  const line = (node: ts.Node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  let ownsFill = false;
  function size(node: ts.Node, value: ts.Expression | undefined, anchor: ts.Node) {
    if (!value || !ts.isNumericLiteral(value)) return;
    const token = options.scriptSizes?.get(Number(value.text));
    if (!token) return;
    const comments = ts.getLeadingCommentRanges(file.text, anchor.getFullStart()) ?? [];
    if (comments.some((c) => file.text.slice(c.pos, c.end).includes(token))) return;
    report(
      line(node),
      "js-layout-px",
      "review",
      value.text + "px size is missing a comment linking it to " + token,
      node.getText(source).slice(0, 120),
    );
  }
  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      /(width|size|step)/i.test(node.name.text)
    ) {
      const list = node.parent;
      size(node, node.initializer, ts.isVariableDeclarationList(list) ? list.parent : node);
    }
    if (ts.isJsxAttribute(node) && node.initializer) {
      const key = node.name.getText(source);
      const value = ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer;
      if (value) {
        const fill = options.fillHost;
        if (
          fill &&
          key === fill.attribute &&
          ts.isStringLiteralLike(value) &&
          value.text.split(/\s+/).includes(fill.recipe)
        )
          ownsFill = true;
        if (["minSize", "defaultSize", "maxSize"].includes(key)) size(node, value, node);
        if (key === "style" && ts.isObjectLiteralExpression(value) && inlineLayout(value))
          report(
            line(node),
            "inline-layout",
            "review",
            "Inline styles set layout lengths. Check for a shared token or recipe",
            value.getText(source).replace(/\s+/g, " ").slice(0, 120),
          );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return ownsFill;
}
