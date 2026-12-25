import ts from "typescript";
import {
  inline,
  parseTsx,
  requireSyntax,
  singleNode,
  Unsupported,
  unwrap,
  type Resolve,
} from "../tsx.ts";
import { directBindings, destructuredInputs } from "./bindings.ts";
import { checkReuse, type Reuse } from "./reuse.ts";

const K = ts.SyntaxKind;
export type Scope = "direct-bindings" | "destructured-inputs";

function memoCall(source: ts.SourceFile, resolve: Resolve) {
  const imports = new Set<ts.Declaration>();
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const react = statement.moduleSpecifier.text === "react";
    const register = (
      node: ts.ImportClause | ts.ImportSpecifier | ts.NamespaceImport,
      memo: boolean,
    ) => {
      const name = node.name?.text;
      if (!name) return;
      requireSyntax(!names.has(name), "Ambiguous import binding.");
      names.add(name);
      if (react && memo) imports.add(node);
    };
    register(clause, true);
    const named = clause.namedBindings;
    if (!named) continue;
    if (ts.isNamespaceImport(named)) register(named, true);
    else
      for (const item of named.elements) {
        if (!item.isTypeOnly) register(item, (item.propertyName ?? item.name).text === "memo");
      }
  }

  const calls: ts.CallExpression[] = [];
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { initializer } of statement.declarationList.declarations) {
      if (!initializer) continue;
      const call = unwrap(initializer);
      if (!ts.isCallExpression(call) || call.questionDotToken) continue;
      const callee = unwrap(call.expression);
      const member =
        ts.isPropertyAccessExpression(callee) &&
        !callee.questionDotToken &&
        callee.name.text === "memo";
      const id = member ? callee.expression : callee;
      const binding = ts.isIdentifier(id) && resolve(id);
      if (binding && imports.has(binding) && ts.isImportSpecifier(binding) !== member)
        calls.push(call);
    }
  }
  const call = singleNode(
    calls,
    "Expected exactly one top-level memo binding imported from React.",
  );
  const [render, compare] = call.arguments;
  requireSyntax(
    ts.isVariableDeclaration(call.parent) &&
      ts.isIdentifier(call.parent.name) &&
      call.arguments.length === 2 &&
      render &&
      compare,
    "Expected a named memo binding with a custom comparator.",
  );
  return {
    component: call.parent.name.text,
    render,
    compare,
  };
}

function comparator(expression: ts.Expression, props: string[], resolve: Resolve): Reuse {
  const { params, result } = inline(expression);
  const [prev, next] = params;
  requireSyntax(
    params.length === 2 &&
      prev &&
      next &&
      ts.isIdentifier(prev.name) &&
      ts.isIdentifier(next.name) &&
      prev.name.text !== next.name.text,
    "Expected two distinct comparator parameters.",
  );

  function operand(expr: ts.Expression) {
    let node = unwrap(expr);
    const path: string[] = [];
    while (
      ts.isPropertyAccessExpression(node) &&
      !node.questionDotToken &&
      ts.isIdentifier(node.name)
    ) {
      path.unshift(node.name.text);
      node = unwrap(node.expression);
    }
    requireSyntax(ts.isIdentifier(node) && path.length, "Expected direct prop comparisons.");
    return { owner: resolve(node), prop: path.join(".") };
  }

  function compile(expr: ts.Expression): Reuse {
    const node = unwrap(expr);
    if (node.kind === K.TrueKeyword || node.kind === K.FalseKeyword)
      return () => node.kind === K.TrueKeyword;
    requireSyntax(ts.isBinaryExpression(node), "Unsupported comparator expression.");
    const op = node.operatorToken.kind;
    if (op === K.AmpersandAmpersandToken || op === K.BarBarToken) {
      const a = compile(node.left);
      const b = compile(node.right);
      return op === K.AmpersandAmpersandToken
        ? (mask) => a(mask) && b(mask)
        : (mask) => a(mask) || b(mask);
    }
    requireSyntax(
      op === K.EqualsEqualsEqualsToken || op === K.ExclamationEqualsEqualsToken,
      "Only ===, !==, && and || are supported.",
    );
    const a = operand(node.left);
    const b = operand(node.right);
    const index = props.indexOf(a.prop);
    requireSyntax(
      index >= 0 &&
        a.prop === b.prop &&
        ((a.owner === prev && b.owner === next) || (a.owner === next && b.owner === prev)),
      "Compare corresponding declared props of the previous and next inputs.",
    );
    const bit = 1 << index;
    return (mask) => Boolean(mask & bit) === (op === K.ExclamationEqualsEqualsToken);
  }
  return compile(result);
}

function metadata(subject: string, scope: Scope) {
  return {
    schemaVersion: 1,
    ruleId: "RC01",
    method: "formula",
    scope,
    subject,
  } as const;
}

export function inputError(subject: string, scope: Scope, reason: string) {
  return {
    ...metadata(subject, scope),
    outcome: "error",
    summary: "Cannot check memo reuse.",
    reason,
  } as const;
}

/** Check only the supported binding fragment. Missing evidence never counts as coverage. */
export function checkMemo(text: string, subject: string, scope: Scope = "direct-bindings") {
  try {
    const parsed = parseTsx(text);
    if (parsed.error !== undefined) return inputError(subject, scope, parsed.error);
    const { source, declaration } = parsed;
    const { component, render, compare } = memoCall(source, declaration);
    const { props, bindings } =
      scope === "destructured-inputs"
        ? destructuredInputs(render, declaration)
        : directBindings(render, declaration);
    const reuse = comparator(compare, props, declaration);
    return { ...metadata(subject, scope), ...checkReuse({ component, props, bindings, reuse }) };
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    return {
      ...metadata(subject, scope),
      outcome: "unknown",
      summary: "Unsupported memo binding.",
      reason: error.message,
    } as const;
  }
}
