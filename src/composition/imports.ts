import ts from "typescript";
import { parseTsx } from "../react/parse.ts";

export interface JsxUse {
  module: string;
  tag: string;
  line: number;
  component?: string;
  /** Syntactic ancestors, outermost first. These need not be mounted. */
  path: string[];
  branches: { line: number; arm: "then" | "else" | "and" | "or" }[];
  callbacks: number;
}

function valueImport(node: ts.ImportDeclaration) {
  const clause = node.importClause;
  if (!clause || clause.isTypeOnly || !ts.isStringLiteral(node.moduleSpecifier)) return;
  const bindings = clause.namedBindings;
  if (
    !clause.name &&
    bindings &&
    ts.isNamedImports(bindings) &&
    bindings.elements.every((item) => item.isTypeOnly)
  )
    return;
  return node.moduleSpecifier.text;
}

/** Inventory imported tags without resolving packages or running application code.
 * A source site is evidence of use, never proof of how often it renders. */
export function inspectJsxImports(text: string) {
  const parsed = parseTsx(text);
  if ("error" in parsed) throw new Error(parsed.error);
  const { source, declaration } = parsed;
  const uses: JsxUse[] = [];
  const imports = new Set<string>();
  function inspect(open: ts.JsxOpeningElement | ts.JsxSelfClosingElement) {
    let tag: ts.Node = open.tagName;
    let suffix = "";
    while (ts.isPropertyAccessExpression(tag)) {
      suffix = "." + tag.name.text + suffix;
      tag = tag.expression;
    }
    if (!ts.isIdentifier(tag)) return;
    const spec = declaration(tag);
    if (!spec || !ts.isImportSpecifier(spec) || spec.isTypeOnly) return;
    const statement = spec.parent.parent.parent;
    if (!ts.isImportDeclaration(statement)) return;
    const module = valueImport(statement);
    if (!module) return;
    const line = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    const use: JsxUse = {
      module,
      tag: (spec.propertyName ?? spec.name).text + suffix,
      line: line(open),
      path: [],
      branches: [],
      callbacks: 0,
    };
    let slot = "children";
    let child: ts.Node = ts.isJsxOpeningElement(open) ? open.parent : open;
    for (let node = child.parent; node; child = node, node = node.parent) {
      if (ts.isJsxAttribute(node)) slot = node.name.getText();
      else if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const parent = ts.isJsxElement(node) ? node.openingElement : node;
        use.path.unshift(parent.tagName.getText() + "." + slot);
        slot = "children";
      } else if (ts.isConditionalExpression(node) || ts.isIfStatement(node)) {
        const then = ts.isIfStatement(node) ? node.thenStatement : node.whenTrue;
        use.branches.unshift({ line: line(node), arm: then === child ? "then" : "else" });
      } else if (ts.isBinaryExpression(node) && node.right === child) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken)
          use.branches.unshift({
            line: line(node),
            arm: op === ts.SyntaxKind.AmpersandAmpersandToken ? "and" : "or",
          });
      } else if (ts.isFunctionLike(node)) {
        if (ts.isFunctionDeclaration(node) && node.name) {
          use.component = node.name.text;
          break;
        }
        if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
          use.component = node.parent.name.text;
          break;
        }
        use.callbacks++;
      }
    }
    uses.push(use);
  }
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) inspect(node);
    if (ts.isImportDeclaration(node)) {
      const value = valueImport(node);
      if (value) imports.add(value);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { imports: [...imports], uses };
}
