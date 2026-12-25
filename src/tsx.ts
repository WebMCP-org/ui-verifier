import ts from "typescript";

// Ask the TS binder for lexical identity without resolving imports, loading a
// project's config, or evaluating any part of the submitted module.
export function parseTsx(text: string) {
  const source = ts.createSourceFile("input.tsx", text, ts.ScriptTarget.Latest, true);
  const options = { noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.ReactJSX };
  const program = ts.createProgram([source.fileName], options, {
    ...ts.createCompilerHost(options),
    getSourceFile: (name) => (name === source.fileName ? source : undefined),
    readFile: () => undefined,
    fileExists: () => false,
  });
  const [error] = program.getSyntacticDiagnostics(source);
  if (error) {
    const { line, character } = source.getLineAndCharacterOfPosition(error.start ?? 0);
    return { error: `TS${error.code} at ${line + 1}:${character + 1}. Invalid TSX syntax.` };
  }
  const checker = program.getTypeChecker();
  function declaration(id: ts.Identifier) {
    const symbol =
      ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
        ? checker.getShorthandAssignmentValueSymbol(id.parent)
        : checker.getSymbolAtLocation(id);
    const declarations = symbol?.declarations;
    return declarations?.length === 1 ? declarations[0] : undefined;
  }
  return { source, declaration };
}

export type Resolve = (id: ts.Identifier) => ts.Declaration | undefined;

export class Unsupported extends Error {}

export function requireSyntax(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Unsupported(reason);
}

export function singleNode<T extends ts.Node>(nodes: readonly T[], reason: string): T {
  const [node] = nodes;
  requireSyntax(node && nodes.length === 1, reason);
  return node;
}

export function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  return expression;
}

export function inline(expression: ts.Expression) {
  const fn = unwrap(expression);
  requireSyntax(
    (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
      !fn.asteriskToken &&
      !fn.typeParameters &&
      !(ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async) &&
      fn.parameters.every((p) => !p.dotDotDotToken && !p.initializer && !p.questionToken),
    "Expected a synchronous inline function without defaults, rest or optional parameters.",
  );
  if (!ts.isBlock(fn.body)) return { params: fn.parameters, result: unwrap(fn.body) };
  const reason = "Expected a single return statement.";
  const statement = singleNode(fn.body.statements, reason);
  requireSyntax(ts.isReturnStatement(statement) && statement.expression, reason);
  return { params: fn.parameters, result: unwrap(statement.expression) };
}
