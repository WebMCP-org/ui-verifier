import ts from "typescript";

const factory = (node: ts.Expression, method: string) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === method
    ? node
    : undefined;

export function literalText(node: ts.Node | undefined) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

// Support CSF object exports and factory stories without evaluating the host's code.
function declarations(sf: ts.SourceFile) {
  const bindings = new Map<string, ts.Expression>();
  const exports = new Map<string, ts.Expression>();
  let meta: ts.Expression | undefined;
  let factoryName: string | undefined;
  for (const node of sf.statements) {
    if (ts.isExportAssignment(node)) meta = node.expression;
    if (!ts.isVariableStatement(node)) continue;
    for (const d of node.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !d.initializer) continue;
      bindings.set(d.name.text, d.initializer);
      if (factory(d.initializer, "meta")) {
        meta = d.initializer;
        factoryName = d.name.text;
      }
      if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
        exports.set(d.name.text, d.initializer);
    }
  }

  return { bindings, exports, meta, factoryName };
}

// Resolve a bounded chain of local variables, member references and object spreads.
// A cycle or a dynamic expression cannot supply a static value.
function reader(bindings: Map<string, ts.Expression>, factoryName?: string) {
  // In CSF factories, both meta.input and a local Story.input expose the
  // original options. An unrelated member such as Fields.input is still an
  // ordinary property and may itself be the declared component.
  function hasFactoryInput(node: ts.Expression, depth: number): boolean {
    if (!factoryName || depth > 20) return false;
    if (ts.isIdentifier(node)) {
      if (node.text === factoryName) return true;
      const local = bindings.get(node.text);
      return !!local && hasFactoryInput(local, depth + 1);
    }
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return hasFactoryInput(node.expression, depth + 1);
    return isStory(node, factoryName);
  }
  function resolve(node: ts.Expression | undefined, depth = 0): ts.Expression | undefined {
    if (!node || depth > 20) return;
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return resolve(node.expression, depth + 1);
    const call = factory(node, "meta") ?? factory(node, "story");
    if (call) return resolve(call.arguments[0], depth + 1);
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "input" &&
      hasFactoryInput(node.expression, depth + 1)
    )
      return resolve(node.expression, depth + 1);
    if (ts.isIdentifier(node) && bindings.has(node.text))
      return resolve(bindings.get(node.text), depth + 1);
    if (ts.isPropertyAccessExpression(node)) {
      const member = property(node.expression, node.name.text, depth + 1);
      if (member && ts.isExpression(member)) return member;
    }
    return node;
  }
  function property(node: ts.Node | undefined, name: string, depth = 0): ts.Node | undefined {
    const object = node && ts.isExpression(node) ? resolve(node, depth) : undefined;
    if (!object || depth > 20 || !ts.isObjectLiteralExpression(object)) return;
    for (const p of object.properties.toReversed()) {
      if (ts.isSpreadAssignment(p)) {
        // An unknown spread after the declared component could replace it.
        // Return the syntax node as an unresolved property, even in a nested spread.
        const spread = resolve(p.expression, depth + 1);
        if (name === "component" && (!spread || !ts.isObjectLiteralExpression(spread))) return p;
        const nested = property(spread, name, depth + 1);
        if (nested) return nested;
      } else if (name === "component" && p.name && ts.isComputedPropertyName(p.name)) {
        return p;
      } else if (
        p.name &&
        (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
        p.name.text === name
      ) {
        if (ts.isPropertyAssignment(p)) return resolve(p.initializer, depth + 1);
        if (ts.isShorthandPropertyAssignment(p)) return resolve(p.name, depth + 1);
        return p;
      }
    }
  }
  function fields(node: ts.Node | undefined, depth = 0): string[] {
    if (!node || depth > 20 || !ts.isObjectLiteralExpression(node)) return [];
    return node.properties.flatMap((p) => {
      if (ts.isSpreadAssignment(p)) return fields(resolve(p.expression), depth + 1);
      return p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))
        ? [p.name.text]
        : [];
    });
  }

  return { property, fields, resolve };
}

function isStory(node: ts.Expression, factoryName: string | undefined) {
  if (!factoryName) return true;
  const call = factory(node, "story");
  if (!call || !ts.isPropertyAccessExpression(call.expression)) return false;
  // Storybook's meta.type<Args>() returns the same meta at runtime. Peel only
  // this type refinement so an unrelated builder cannot contribute stories.
  let receiver = call.expression.expression;
  while (
    ts.isCallExpression(receiver) &&
    receiver.arguments.length === 0 &&
    ts.isPropertyAccessExpression(receiver.expression) &&
    receiver.expression.name.text === "type"
  ) {
    receiver = receiver.expression.expression;
  }
  return ts.isIdentifier(receiver) && receiver.text === factoryName;
}

export function readCsf(sf: ts.SourceFile, unsupported: string[]) {
  const { bindings, exports, meta, factoryName } = declarations(sf);
  const { property, fields, resolve } = reader(bindings, factoryName);
  const title = literalText(property(meta, "title"));
  if (!title || !exports.size) {
    unsupported.push(sf.fileName);
    return;
  }
  const base = literalText(property(meta, "id")) ?? title;

  const selection = (field: string) => {
    const list = property(meta, field);
    if (!list) return;
    if (
      !ts.isArrayLiteralExpression(list) ||
      list.elements.some((el) => literalText(el) === undefined)
    ) {
      unsupported.push(sf.fileName + " · dynamic " + field);
      return;
    }
    return list.elements.map(literalText);
  };
  const include = selection("includeStories");
  const exclude = selection("excludeStories");

  const stories = [...exports].filter(([key, node]) => {
    if (key === "__namedExportsOrder" || exclude?.includes(key)) return false;
    if (include && !include.includes(key)) return false;
    return isStory(node, factoryName);
  });
  function storyObject(node: ts.Expression) {
    return (
      resolve(node) ??
      (factory(node, "story")?.arguments.length === 0
        ? ts.factory.createObjectLiteralExpression()
        : undefined)
    );
  }
  return { title, base, meta, stories, property, fields, storyObject };
}
