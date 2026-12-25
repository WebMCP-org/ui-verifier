import ts from "typescript";
import { inlineLayouts } from "./inline-layouts.ts";
import { storyNameFromExport, toId } from "storybook/internal/csf";
import type { Source } from "./source.ts";

export interface Story<Book extends string = string> {
  book: Book;
  id: string;
  owner: string;
  path: string;
  line: number;
  endLine: number;
  title: string;
  name: string;
  play: boolean;
  /** A direct expect, assertion or throw in the play body. Delegated checks
   * are intentionally separate from what can be verified from this file. */
  assertion: boolean;
  controls?: {
    names: string[];
    render: "default" | "args" | "fixed" | "hook" | "unknown";
  };
}
function contains(node: ts.Node | undefined, match: (n: ts.Node) => boolean): boolean {
  return (
    !!node &&
    (match(node) || !!ts.forEachChild(node, (child) => contains(child, match) || undefined))
  );
}
function assertion(node: ts.Node) {
  if (ts.isThrowStatement(node)) return true;
  if (!ts.isCallExpression(node)) return false;
  let callee = node.expression;
  while (ts.isPropertyAccessExpression(callee)) callee = callee.expression;
  return ts.isIdentifier(callee) && ["expect", "assert"].includes(callee.text);
}
function renderer(node: ts.Node | undefined) {
  if (!node) return "default";
  if (!(ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)))
    return "unknown";
  if (contains(node.body, (n) => ts.isIdentifier(n) && n.text === "useArgs")) return "hook";
  if (node.parameters.length) return "args";
  if (contains(node.body, (n) => ts.isIdentifier(n) && n.text === "arguments")) return "unknown";
  return "fixed";
}

/** Inspect CSF files as syntax, without importing application modules.
 * The build's index remains authoritative. Unknown metadata is returned to
 * the caller so it can surface gaps or fail a parity check. */
export function storyInventory<Book extends string>(
  files: readonly Source[],
  bookFor: (file: Source) => Book | undefined,
) {
  const stories: Story<Book>[] = [];
  const ids = new Map<Book, Set<string>>();
  const unsupported: string[] = [];
  const duplicates: string[][] = [];
  const inline = inlineLayouts();
  const printer = ts.createPrinter({ removeComments: true });
  for (const file of files) {
    const book = bookFor(file);
    if (book === undefined) continue;
    const known = ids.get(book) ?? new Set<string>();
    ids.set(book, known);
    const sf = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest);
    inline.scan(sf);
    const bindings = new Map<string, ts.Expression>();
    const exports = new Map<string, ts.Expression>();
    let meta: ts.Expression | undefined;
    const factory = (node: ts.Expression, method: string) =>
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === method
        ? node
        : undefined;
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
      if (ts.isPropertyAccessExpression(node) && node.name.text === "input" && factoryName)
        return resolve(node.expression, depth + 1);
      if (ts.isIdentifier(node) && bindings.has(node.text))
        return resolve(bindings.get(node.text), depth + 1);
      if (ts.isPropertyAccessExpression(node)) {
        const member = property(node.expression, node.name.text, depth + 1);
        if (member && ts.isExpression(member)) return member;
      }
      return node;
    }
    function property(
      node: ts.Expression | undefined,
      name: string,
      depth = 0,
    ): ts.Node | undefined {
      const object = resolve(node, depth);
      if (!object || depth > 20 || !ts.isObjectLiteralExpression(object)) return;
      for (const p of object.properties.toReversed()) {
        if (ts.isSpreadAssignment(p)) {
          const nested = property(p.expression, name, depth + 1);
          if (nested) return nested;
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

    // Inspect only explicit CSF controls. Docgen and runtime decorators can
    // supply others. A fixed render with visible controls is a review signal.
    function controls(node: ts.Expression): Story["controls"] {
      const local = property(node, "argTypes");
      const shared = property(meta, "argTypes");
      const candidates = new Set([...fields(shared), ...fields(local)]);
      if (!candidates.size) return;
      function get(obj: ts.Node | undefined, key: string) {
        return obj && ts.isExpression(obj) ? property(obj, key) : undefined;
      }
      const own = get(property(node, "parameters"), "controls");
      const inherited = get(property(meta, "parameters"), "controls");
      const param = (key: string) => get(own, key) ?? get(inherited, key);
      if (param("disable")?.kind === ts.SyntaxKind.TrueKeyword) return;
      function list(key: string) {
        const values = param(key);
        return values && ts.isArrayLiteralExpression(values)
          ? values.elements.map(text)
          : undefined;
      }
      const include = list("include");
      const exclude = list("exclude");
      const names = [...candidates]
        .filter((name) => {
          if ((include && !include.includes(name)) || exclude?.includes(name)) return false;
          const direct = get(local, name);
          const common = get(shared, name);
          const control = get(direct, "control") ?? get(common, "control");
          const disabled =
            get(get(direct, "table"), "disable") ?? get(get(common, "table"), "disable");
          return (
            !!control &&
            control.kind !== ts.SyntaxKind.FalseKeyword &&
            control.kind !== ts.SyntaxKind.NullKeyword &&
            disabled?.kind !== ts.SyntaxKind.TrueKeyword
          );
        })
        .sort();
      if (!names.length) return;
      return { names, render: renderer(property(node, "render") ?? property(meta, "render")) };
    }
    function text(node: ts.Node | undefined) {
      return node && ts.isStringLiteralLike(node) ? node.text : undefined;
    }
    const title = text(property(meta, "title"));
    if (!title || !exports.size) {
      unsupported.push(file.path);
      continue;
    }
    const base = text(property(meta, "id")) ?? title;
    const signatures = new Map<string, string[]>();
    const selection = (field: string) => {
      const list = property(meta, field);
      if (!list) return;
      if (
        !ts.isArrayLiteralExpression(list) ||
        list.elements.some((el) => text(el) === undefined)
      ) {
        unsupported.push(file.path + " · dynamic " + field);
        return;
      }
      return list.elements.map(text);
    };
    const include = selection("includeStories");
    const exclude = selection("excludeStories");
    for (const [key, node] of exports) {
      if (
        key === "__namedExportsOrder" ||
        exclude?.includes(key) ||
        (include && !include.includes(key))
      )
        continue;
      if (factoryName) {
        const call = factory(node, "story");
        if (
          !call ||
          !ts.isPropertyAccessExpression(call.expression) ||
          !ts.isIdentifier(call.expression.expression) ||
          call.expression.expression.text !== factoryName
        )
          continue;
      }
      const name = storyNameFromExport(key);
      const id = toId(base, name);
      const play = property(node, "play") ?? property(meta, "play");
      if (known.has(id)) {
        unsupported.push(file.path + " · duplicate story ID " + id);
        continue;
      }
      known.add(id);
      stories.push({
        book,
        id,
        title,
        name: text(property(node, "name")) ?? name,
        path: file.path,
        owner: file.owner,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        endLine: sf.getLineAndCharacterOfPosition(node.end).line + 1,
        assertion: contains(play, assertion),
        controls: controls(node),
        play:
          !!play &&
          !(ts.isIdentifier(play) && play.text === "undefined") &&
          play.kind !== ts.SyntaxKind.NullKeyword,
      });
      // Stay within a single CSF file. The same AST under a different provider
      // or import binding need not represent the same example.
      const object =
        resolve(node) ??
        (factory(node, "story")?.arguments.length === 0
          ? ts.factory.createObjectLiteralExpression()
          : undefined);
      if (!object || !ts.isObjectLiteralExpression(object)) continue;
      const semantic = object.properties.filter(
        (p) =>
          !ts.isPropertyAssignment(p) || (text(p.name) !== "name" && p.name.getText(sf) !== "name"),
      );
      const body = ts.factory.updateObjectLiteralExpression(object, semantic);
      const signature = printer.printNode(ts.EmitHint.Expression, body, sf);
      const peers = signatures.get(signature) ?? [];
      peers.push(book + "/" + id);
      signatures.set(signature, peers);
    }
    duplicates.push(...[...signatures.values()].filter((d) => d.length > 1));
  }
  return { stories, duplicates, unsupported, inline: inline.report() };
}
