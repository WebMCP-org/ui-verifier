import ts from "typescript";
import { TokenType } from "@csstools/css-tokenizer";
import { layoutValue } from "./layout-css.ts";
import type { Source } from "./source.ts";
import type { LayoutOptions, ReportLayout } from "./layout.ts";

const layoutKey =
  /^(?:(?:rowGap|columnGap|gap|flexBasis)|(?:padding|margin|inset)(?:Top|Right|Bottom|Left|(?:Block|Inline)(?:Start|End)?)?|(?:min|max)?(?:Width|Height|InlineSize|BlockSize)|grid(?:Template(?:Rows|Columns)?|Auto(?:Rows|Columns))?)$/i;
function unwrap(node: ts.Expression) {
  while (
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node)
  )
    node = node.expression;
  return node;
}

function inlineLayout(
  style: ts.ObjectLiteralExpression,
  options: LayoutOptions,
  line: (node: ts.Node) => number,
  report: ReportLayout,
) {
  let literal = false;
  for (const field of style.properties) {
    if (
      !ts.isPropertyAssignment(field) ||
      !(ts.isIdentifier(field.name) || ts.isStringLiteralLike(field.name)) ||
      !layoutKey.test(field.name.text)
    )
      continue;
    const value = unwrap(field.initializer);
    if (ts.isStringLiteralLike(value)) {
      const property = field.name.text.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
      const tokens = layoutValue(property, value.text, options.trackFill, line(field), report);
      if (
        tokens.some(
          (p) =>
            (p[0] === TokenType.Dimension || p[0] === TokenType.Percentage) && p[4].value !== 0,
        )
      )
        literal = true;
    } else {
      const number = ts.isPrefixUnaryExpression(value) ? value.operand : value;
      if (ts.isNumericLiteral(number) && Number(number.text) !== 0) literal = true;
    }
  }
  return literal;
}

/** Inspect the attribute or variable that owns each literal. A single string
 * elsewhere in a component must never opt that component into a recipe. */
export function auditLayoutScript(file: Source, options: LayoutOptions, report: ReportLayout) {
  const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
  const line = (node: ts.Node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  let ownsFill = false;
  // Resolve a single, unambiguous module-level const. Imported styles,
  // function calls and shadowed names require runtime information.
  const constants = new Map<string, ts.ObjectLiteralExpression | undefined>();
  const references = new Set<string>();
  const styles = new Map<ts.ObjectLiteralExpression, ts.Node>();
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
      (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) &&
      ts.isIdentifier(node.name)
    ) {
      const id = node.name.text;
      const list = node.parent;
      const value =
        !constants.has(id) &&
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        ts.isVariableDeclarationList(list) &&
        list.flags & ts.NodeFlags.Const &&
        ts.isSourceFile(list.parent.parent)
          ? unwrap(node.initializer)
          : undefined;
      constants.set(id, value && ts.isObjectLiteralExpression(value) ? value : undefined);
    }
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
        if (key === "style") {
          const expression = unwrap(value);
          if (ts.isObjectLiteralExpression(expression)) styles.set(expression, node);
          else if (ts.isIdentifier(expression)) references.add(expression.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  for (const name of references) {
    const style = constants.get(name);
    if (style) styles.set(style, style);
  }
  for (const [style, anchor] of styles) {
    if (inlineLayout(style, options, line, report))
      report(
        line(anchor),
        "inline-layout",
        "review",
        "Inline styles set layout lengths. Check for a shared token or recipe",
        style.getText(source).replace(/\s+/g, " ").slice(0, 120),
      );
  }
  return ownsFill;
}
