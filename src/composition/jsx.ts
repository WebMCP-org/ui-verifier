import ts from "typescript";
import {
  compositionRule,
  verifyComposition,
  type SourceComposition,
  type LocatedPart,
} from "./placement.ts";
import type { Finding } from "../policy/report.ts";
import { parseTsx, requireSyntax, singleNode, Unsupported, type Resolve } from "../tsx.ts";

export interface JsxComposition extends SourceComposition {
  /** The named, top-level function or arrow returning the JSX. */
  component: string;
  maxCases?: number;
}

function unwrap(node: ts.Expression) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    node = node.expression;
  return node;
}

function componentBody(file: ts.SourceFile, name: string) {
  const bodies: ts.ConciseBody[] = [];
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name && statement.body)
      bodies.push(statement.body);
    if (!ts.isVariableStatement(statement)) continue;
    for (const d of statement.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
      const value = unwrap(d.initializer);
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) bodies.push(value.body);
    }
  }
  return singleNode(bodies, "Choose one top-level function or arrow named " + name + ".");
}

type Facts = Readonly<Record<string, boolean>>;
const K = ts.SyntaxKind;
const printer = ts.createPrinter({ removeComments: true });
function condition(expr: ts.Expression, truth: boolean, facts: Facts): Facts | null {
  const node = unwrap(expr);
  if (ts.isPrefixUnaryExpression(node) && node.operator === K.ExclamationToken)
    return condition(node.operand, !truth, facts);
  if (node.kind === K.TrueKeyword || node.kind === K.FalseKeyword)
    return (node.kind === K.TrueKeyword) === truth ? facts : null;
  const path = (value: ts.Expression): boolean =>
    ts.isIdentifier(value) ||
    (ts.isPropertyAccessExpression(value) && !value.questionDotToken && path(value.expression));
  const term = (value: ts.Expression) =>
    path(value) ||
    ts.isStringLiteral(value) ||
    ts.isNumericLiteral(value) ||
    value.kind === K.NullKeyword;
  requireSyntax(
    path(node) ||
      (ts.isBinaryExpression(node) &&
        [K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.InKeyword].includes(
          node.operatorToken.kind,
        ) &&
        term(node.left) &&
        term(node.right)),
    "Use a stable named condition instead of " + node.getText().slice(0, 80) + ".",
  );
  const name = printer.printNode(ts.EmitHint.Expression, node, node.getSourceFile());
  if (Object.hasOwn(facts, name) && facts[name] !== truth) return null;
  return { ...facts, [name]: truth };
}

type Body = {
  source: ts.SourceFile;
  declaration: Resolve;
};
type Parent = { owner?: string; slot?: string };

/** Project explicit JSX occurrences from the return expression. Slot edges
 * cross fragments, parentheses and local const references. Never invoke a
 * component, imported helper, getter or render callback. */
function project({ source, declaration }: Body, component: string, contract?: JsxComposition) {
  const body = componentBody(source, component);
  const parts: LocatedPart[] = [];
  const resolving = new Set<ts.Declaration>();
  let visits = 0;
  const interesting = contract && new Set(contract.parts.map((p) => p.part));
  const selected = (part: string) => !interesting || interesting.has(part);
  const closed = new Set(contract?.closedChildren);
  const direct = ({ owner, slot }: Parent) =>
    owner !== undefined && closed.has(owner) && (slot ?? "children") === "children";
  // Unsupported expressions must also account for aliases. For example,
  // rows.map(() => item) can repeat a single locally declared element.
  const inspected = new Map<ts.Node, boolean>();
  function mayContainPart(node: ts.Node): boolean {
    const cached = inspected.get(node);
    if (cached !== undefined) return cached;
    inspected.set(node, false);
    if (ts.isIdentifier(node)) {
      const ref = declaration(node);
      if (ref && ts.isVariableDeclaration(ref)) {
        // A later assignment can put a selected element in an empty binding.
        const fixed =
          ts.isVariableDeclarationList(ref.parent) && ref.parent.flags & ts.NodeFlags.Const;
        if (!fixed || (ref.initializer && mayContainPart(ref.initializer))) {
          inspected.set(node, true);
          return true;
        }
      }
    }
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      selected(node.tagName.getText())
    ) {
      inspected.set(node, true);
      return true;
    }
    const found = Boolean(ts.forEachChild(node, mayContainPart));
    inspected.set(node, found);
    return found;
  }
  function slot(parent: Parent, name: string): Parent {
    return { ...parent, slot: parent.slot ? parent.slot + "." + name : name };
  }
  function visitElement(
    node: ts.JsxElement | ts.JsxSelfClosingElement,
    parent: Parent,
    facts: Facts,
  ) {
    const open = ts.isJsxElement(node) ? node.openingElement : node;
    const part = open.tagName.getText();
    const { line, character } = source.getLineAndCharacterOfPosition(open.getStart());
    if (selected(part) || direct(parent))
      parts.push({
        ...parent,
        part,
        when: facts,
        source: { line: line + 1, column: character + 1 },
      });
    const attributes = open.attributes.properties;
    for (const [i, attr] of attributes.entries()) {
      if (ts.isJsxSpreadAttribute(attr)) {
        requireSyntax(
          !closed.has(part),
          "A spread can supply unobserved children to " + part + ".",
        );
        requireSyntax(!mayContainPart(attr), "Make JSX inside a spread an explicit named slot.");
        continue;
      }
      if (!attr.initializer || ts.isStringLiteral(attr.initializer)) {
        requireSyntax(
          !closed.has(part) || attr.name.getText() !== "children",
          "Expected explicit JSX children.",
        );
        continue;
      }
      const before = parts.length;
      const name = attr.name.getText();
      visit(attr.initializer, { owner: part, slot: name }, facts);
      if (parts.length > before) {
        const replaced =
          name === "children" &&
          ts.isJsxElement(node) &&
          node.children.some((child) =>
            ts.isJsxText(child)
              ? Boolean(child.text.trim())
              : !ts.isJsxExpression(child) || Boolean(child.expression),
          );
        requireSyntax(!replaced, "Element children replace the explicit children slot.");
        requireSyntax(
          !attributes
            .slice(i + 1)
            .some((a) => ts.isJsxSpreadAttribute(a) || a.name.getText() === name),
          "A later attribute may overwrite the " + name + " slot.",
        );
      }
    }
    if (ts.isJsxElement(node))
      for (const child of node.children) visit(child, { owner: part }, facts);
  }

  function visitBinding(node: ts.Identifier, parent: Parent, facts: Facts) {
    const value = declaration(node);
    if (!value || !ts.isVariableDeclaration(value) || !ts.isIdentifier(value.name)) {
      requireSyntax(
        !direct(parent) || (node.text === "undefined" && !value),
        "Cannot enumerate the children supplied by " + node.text + ".",
      );
      requireSyntax(
        parent.owner || node.text === "undefined",
        "Return explicit JSX for the component root.",
      );
      return;
    }
    requireSyntax(!resolving.has(value), "Recursive slot value " + node.text + ".");
    requireSyntax(
      value.initializer &&
        ts.isVariableDeclarationList(value.parent) &&
        value.parent.flags & ts.NodeFlags.Const,
      "Use a local const for " + node.text + ".",
    );
    resolving.add(value);
    visit(value.initializer, parent, facts);
    resolving.delete(value);
  }

  function visitObjectSlots(node: ts.ObjectLiteralExpression, parent: Parent, facts: Facts) {
    // Work backwards to detect overwritten slots, including writes
    // through later spreads and computed names.
    let dynamic = false;
    const names = new Set<string>();
    for (const property of [...node.properties].reverse()) {
      if (!property.name || ts.isComputedPropertyName(property.name)) {
        requireSyntax(!mayContainPart(property), "Use an explicit, statically named object slot.");
        dynamic = true;
        continue;
      }
      const name = ts.isStringLiteral(property.name) ? property.name.text : property.name.getText();
      const before = parts.length;
      if (ts.isPropertyAssignment(property)) visit(property.initializer, slot(parent, name), facts);
      else if (ts.isShorthandPropertyAssignment(property))
        visit(property.name, slot(parent, name), facts);
      else requireSyntax(!mayContainPart(property), "Use a fixed JSX value for " + name + ".");
      if (parts.length > before) {
        // Slot paths use dots for nesting. A literal key must never impersonate a path.
        requireSyntax(
          !name.includes("."),
          "A literal dot in an object key makes the JSX slot ambiguous.",
        );
        requireSyntax(!dynamic && !names.has(name), "A later property may overwrite " + name + ".");
      }
      names.add(name);
    }
  }

  function visit(input: ts.Expression | ts.JsxChild, parent: Parent, facts: Facts | null) {
    if (!facts) return;
    if (ts.isJsxText(input)) {
      requireSyntax(
        !direct(parent) || !input.text.trim(),
        "Expected named elements in the closed slot.",
      );
      return;
    }
    requireSyntax(++visits <= 10000, "JSX expansion exceeded 10,000 visits.");
    if (ts.isJsxExpression(input)) {
      // Data props and opaque siblings in a fragment cannot change the
      // placement of an explicitly declared tag. Only split on a guard
      // when its expression contains a part or a possible alias.
      if (input.expression && (direct(parent) || mayContainPart(input.expression)))
        visit(input.expression, parent, facts);
      return;
    }
    const node = unwrap(input);
    if (ts.isJsxFragment(node)) {
      for (const child of node.children) visit(child, parent, facts);
    } else if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      visitElement(node, parent, facts);
    } else if (ts.isConditionalExpression(node)) {
      visit(node.whenTrue, parent, condition(node.condition, true, facts));
      visit(node.whenFalse, parent, condition(node.condition, false, facts));
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === K.AmpersandAmpersandToken
    ) {
      visit(node.right, parent, condition(node.left, true, facts));
    } else if (ts.isIdentifier(node)) {
      visitBinding(node, parent, facts);
    } else if (ts.isObjectLiteralExpression(node) && parent.slot && !direct(parent)) {
      visitObjectSlots(node, parent, facts);
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) visit(element, parent, facts);
    } else {
      requireSyntax(
        !direct(parent) || [K.NullKeyword, K.FalseKeyword, K.TrueKeyword].includes(node.kind),
        "Cannot enumerate children in " + K[node.kind] + ".",
      );
      requireSyntax(
        !mayContainPart(node),
        "A declared part occurs in unsupported " + K[node.kind] + ". Extract a fixed JSX slot.",
      );
      if (!parent.owner && node.kind !== K.NullKeyword && node.kind !== K.FalseKeyword)
        throw new Unsupported("Return explicit JSX for the component root.");
    }
  }
  function returns(node: ts.Node): boolean {
    return (
      ts.isReturnStatement(node) ||
      (!ts.isFunctionLike(node) && Boolean(ts.forEachChild(node, returns)))
    );
  }
  if (!ts.isBlock(body)) visit(body, {}, {});
  else {
    let facts: Facts | null = {};
    let returned = false;
    for (const statement of body.statements) {
      if (facts === null) break;
      if (ts.isReturnStatement(statement)) {
        if (statement.expression) visit(statement.expression, {}, facts);
        returned = true;
        break;
      }
      if (!returns(statement)) continue;
      requireSyntax(
        ts.isIfStatement(statement) && !statement.elseStatement,
        "Use an early return or a conditional expression.",
      );
      const arm = statement.thenStatement;
      const reason = "Expected a single guarded return.";
      const branch = ts.isBlock(arm) ? singleNode(arm.statements, reason) : arm;
      requireSyntax(ts.isReturnStatement(branch), reason);
      if (branch.expression)
        visit(branch.expression, {}, condition(statement.expression, true, facts));
      facts = condition(statement.expression, false, facts);
    }
    requireSyntax(returned, "The component needs a final return.");
  }
  return parts;
}

/** Read-only discovery. These are syntactic observations, never obligations.
 * A caller must separately decide what should be required and review guards. */
export function proposeJsxComposition(text: string, component: string) {
  try {
    const parsed = parseTsx(text);
    if ("error" in parsed) throw new Error(parsed.error);
    const occurrences = project(parsed, component);
    return { kind: "proposal" as const, component, occurrences };
  } catch (error) {
    return {
      kind: "unknown" as const,
      component,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export function checkJsxComposition(
  text: string,
  subject: string,
  contract: JsxComposition,
): Finding {
  const base = {
    ruleId: compositionRule,
    subject,
    scope: "explicit JSX slots",
    method: "formula" as const,
  };
  try {
    if (!contract?.component?.trim() || !Array.isArray(contract.parts))
      throw new Error("Supply a component and its declared parts.");
    const parsed = parseTsx(text);
    if ("error" in parsed) throw new Error(parsed.error);
    const model = project(parsed, contract.component, contract);
    const result = verifyComposition(subject, contract, model, contract.maxCases);
    return {
      ...result,
      scope: base.scope + " of " + contract.component,
      assumptions: [
        ...(result.assumptions ?? []),
        "Only named JSX written in this return tree and its const aliases is checked. Component internals and external values are opaque.",
      ],
    };
  } catch (error) {
    const unsupported = error instanceof Unsupported;
    return {
      ...base,
      outcome: unsupported ? "unknown" : "error",
      summary: unsupported ? "Unsupported composition." : "Invalid composition input.",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
