import ts from "typescript";
import { inline, requireSyntax, singleNode, unwrap, type Resolve } from "../tsx.ts";
import { maxProps, type Binding } from "./reuse.ts";

const K = ts.SyntaxKind;

function position(node: ts.Node) {
  const { line, character } = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart());
  return { line: line + 1, column: character + 1 };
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
export function destructuredInputs(render: ts.Expression, resolve: Resolve) {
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
  const reason = "Expected a single props parameter without a default.";
  const param = singleNode(fn.parameters, reason);
  requireSyntax(!param.initializer && !param.dotDotDotToken && !param.questionToken, reason);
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
    const references = reads.get(binding);
    requireSyntax(references, "Cannot resolve input binding " + prop + ".");
    const read = references[0];
    const parent = read?.parent;
    if (
      references.length === 1 &&
      parent &&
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

export function directBindings(render: ts.Expression, resolve: Resolve) {
  const { params, result } = inline(render);
  const param = singleNode(params, "Expected a single props parameter.");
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
