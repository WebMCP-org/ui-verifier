import ts from "typescript";
import { checkReuse, maxProps, type Binding, type Reuse } from "./reuse.ts";

const K = ts.SyntaxKind;
export type Scope = "direct-bindings" | "destructured-inputs";

class Unsupported extends Error {}

function requireSyntax(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Unsupported(reason);
}

function position(node: ts.Node) {
  const { line, character } = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart());
  return { line: line + 1, column: character + 1 };
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  return expression;
}

function inline(expression: ts.Expression) {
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
  const [statement] = fn.body.statements;
  requireSyntax(
    fn.body.statements.length === 1 && ts.isReturnStatement(statement) && statement.expression,
    "Expected a single return statement.",
  );
  return { params: fn.parameters, result: unwrap(statement.expression) };
}

// Ask the TS binder for lexical identity without resolving imports, loading a
// project's config, or evaluating any part of the submitted module.
function parse(text: string) {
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

type Resolve = (id: ts.Identifier) => ts.Declaration | undefined;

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
  requireSyntax(
    calls.length === 1,
    "Expected exactly one top-level memo binding imported from React.",
  );
  const call = calls[0];
  requireSyntax(
    ts.isVariableDeclaration(call.parent) &&
      ts.isIdentifier(call.parent.name) &&
      call.arguments.length === 2,
    "Expected a named memo binding with a custom comparator.",
  );
  return {
    component: call.parent.name.text,
    render: call.arguments[0],
    compare: call.arguments[1],
  };
}

function comparator(expression: ts.Expression, props: string[], resolve: Resolve): Reuse {
  const { params, result } = inline(expression);
  const [prev, next] = params;
  requireSyntax(
    params.length === 2 &&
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

function propTypes(type: ts.TypeNode | undefined, resolve: Resolve) {
  if (
    type &&
    ts.isTypeReferenceNode(type) &&
    ts.isIdentifier(type.typeName) &&
    !type.typeArguments
  ) {
    const alias = resolve(type.typeName);
    requireSyntax(
      alias && ts.isTypeAliasDeclaration(alias) && !alias.typeParameters,
      "Expected a local props type alias.",
    );
    type = alias.type;
  }
  requireSyntax(
    type && ts.isTypeLiteralNode(type) && type.members.length <= maxProps,
    `Expected a local type literal with at most ${maxProps} props.`,
  );
  const fields = new Map<string, ts.SyntaxKind>();
  for (const member of type.members) {
    requireSyntax(
      ts.isPropertySignature(member) &&
        ts.isIdentifier(member.name) &&
        !member.questionToken &&
        member.type &&
        (member.type.kind === K.StringKeyword ||
          member.type.kind === K.BooleanKeyword ||
          ts.isFunctionTypeNode(member.type)),
      "Only required string, boolean and function props are supported.",
    );
    const name = member.name.text;
    requireSyntax(
      !fields.has(name) && !["ref", "key", "children", "__proto__"].includes(name),
      "Duplicate or reserved prop.",
    );
    fields.set(name, member.type.kind);
  }
  return fields;
}

function destructure(pattern: ts.BindingName, resolve: Resolve) {
  requireSyntax(ts.isObjectBindingPattern(pattern), "Expected destructured props.");
  return pattern.elements.map((binding) => {
    const key = binding.propertyName ?? binding.name;
    requireSyntax(
      ts.isIdentifier(key) &&
        ts.isIdentifier(binding.name) &&
        !binding.dotDotDotToken &&
        !binding.initializer &&
        resolve(binding.name) === binding,
      "Expected flat, unambiguous prop bindings without defaults or rest.",
    );
    return { prop: key.text, binding };
  });
}

// For a named component we can ask a different question without translating
// hooks, helper calls or child components. Does reuse preserve *all* inputs
// destructured by the function? Only split an object if that is its sole read.
function destructuredInputs(render: ts.Expression, resolve: Resolve) {
  const fn = ts.isIdentifier(render) && resolve(render);
  requireSyntax(
    fn &&
      ts.isFunctionDeclaration(fn) &&
      ts.isSourceFile(fn.parent) &&
      fn.body &&
      !(ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async) &&
      !fn.asteriskToken,
    "Expected a local synchronous function declaration.",
  );
  const [param] = fn.parameters;
  requireSyntax(
    fn.parameters.length === 1 &&
      !param.initializer &&
      !param.dotDotDotToken &&
      !param.questionToken,
    "Expected a single props parameter without a default.",
  );
  const inputs = destructure(param.name, resolve);
  const reads = new Map<ts.Declaration, ts.Identifier[]>();
  for (const { binding } of inputs) reads.set(binding, []);
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node)) {
      requireSyntax(
        node.text !== "arguments" && node.text !== "eval",
        "Indirect access to input bindings.",
      );
      const declaration = resolve(node);
      if (declaration) reads.get(declaration)?.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(fn.body);
  const bindings = inputs.flatMap(({ prop, binding }) => {
    const references = reads.get(binding)!;
    const read = references[0];
    const parent = read?.parent;
    if (
      references.length === 1 &&
      ts.isVariableDeclaration(parent) &&
      parent.initializer === read &&
      ts.isObjectBindingPattern(parent.name)
    ) {
      return destructure(parent.name, resolve).map((field) => ({
        prop: `${prop}.${field.prop}`,
        use: "destructured field",
        ...position(field.binding),
      }));
    }
    return [{ prop, use: "component input", ...position(read ?? binding) }];
  });
  const props = bindings.map(({ prop }) => prop);
  requireSyntax(
    props.length && props.length <= maxProps && new Set(props).size === props.length,
    `Expected between 1 and ${maxProps} distinct destructured inputs.`,
  );
  return { props, bindings };
}

function directBindings(render: ts.Expression, resolve: Resolve) {
  const { params, result } = inline(render);
  requireSyntax(params.length === 1, "Expected a single props parameter.");
  const [param] = params;
  const fields = propTypes(param.type, resolve);
  const locals = new Map<ts.Declaration, string>();
  for (const { prop, binding } of destructure(param.name, resolve)) {
    requireSyntax(fields.has(prop), "Expected a declared prop.");
    locals.set(binding, prop);
  }
  const bindings: Binding[] = [];
  function record(node: ts.Expression, use: string, callback = false) {
    const local = ts.isIdentifier(node) && resolve(node);
    const prop = local && locals.get(local);
    requireSyntax(
      prop && (fields.get(prop) === K.FunctionType) === callback,
      `Expected a direct ${callback ? "callback" : "value"} prop in ${use}.`,
    );
    bindings.push({ prop, use, ...position(node) });
    return fields.get(prop);
  }
  function value(expr: ts.Expression, use: string) {
    const node = unwrap(expr);
    if (
      ts.isStringLiteral(node) ||
      ts.isNumericLiteral(node) ||
      node.kind === K.TrueKeyword ||
      node.kind === K.FalseKeyword
    )
      return;
    if (ts.isPrefixUnaryExpression(node) && node.operator === K.ExclamationToken) {
      requireSyntax(
        record(unwrap(node.operand), use) === K.BooleanKeyword,
        "Negation requires a boolean prop.",
      );
    } else record(node, use);
  }
  function handler(expr: ts.Expression, name: string) {
    const node = unwrap(expr);
    const use = `${name} handler`;
    if (ts.isIdentifier(node)) {
      record(node, use, true);
      return;
    }
    requireSyntax(
      ts.isArrowFunction(node) && !node.parameters.length,
      "Expected a zero-argument event wrapper.",
    );
    const call = inline(node).result;
    requireSyntax(
      ts.isCallExpression(call) && !call.questionDotToken,
      "Expected one callback invocation.",
    );
    record(unwrap(call.expression), use, true);
    call.arguments.forEach((arg, i) => value(arg, `${name} argument ${i + 1}`));
  }
  function jsx(node: ts.Node) {
    if (ts.isJsxText(node)) return;
    if (ts.isJsxExpression(node)) {
      requireSyntax(node.expression && !node.dotDotDotToken, "Expected a direct JSX text binding.");
      value(node.expression, "text");
      return;
    }
    requireSyntax(
      ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node),
      "Expected a fixed native JSX tree.",
    );
    const tag = ts.isJsxElement(node) ? node.openingElement : node;
    requireSyntax(
      ts.isIdentifier(tag.tagName) && /^[a-z][a-z0-9]*$/.test(tag.tagName.text),
      "Only fixed intrinsic JSX tags are supported.",
    );
    const names = new Set<string>();
    for (const attr of tag.attributes.properties) {
      requireSyntax(
        ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name),
        "Unsupported JSX spread or namespaced attribute.",
      );
      const name = attr.name.text;
      requireSyntax(
        !names.has(name) && !["ref", "key", "children", "dangerouslySetInnerHTML"].includes(name),
        "Duplicate or reserved JSX attribute.",
      );
      names.add(name);
      const init = attr.initializer;
      const event = /^on[A-Z]/.test(name);
      if (!event && (!init || ts.isStringLiteral(init))) continue;
      requireSyntax(
        init && ts.isJsxExpression(init) && init.expression,
        "Expected a JSX expression.",
      );
      if (event) handler(init.expression, name);
      else value(init.expression, name);
    }
    if (ts.isJsxElement(node)) node.children.forEach(jsx);
  }
  jsx(result);
  return { props: [...fields.keys()], bindings };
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
    const parsed = parse(text);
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
