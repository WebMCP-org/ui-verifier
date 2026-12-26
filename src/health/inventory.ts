import ts from "typescript";
import { inlineLayouts } from "./inline-layouts.ts";
import { storyNameFromExport, toId } from "storybook/internal/csf";
import type { Source } from "./source.ts";

import { readCsf, literalText as text } from "./csf.ts";
type Csf = NonNullable<ReturnType<typeof readCsf>>;

export type StoryComponent =
  | { kind: "import"; module: string; name: string }
  | { kind: "literal"; name: string };

/** Only record the declared subject. A JSX child, filename or matching
 * title cannot tell us what a story actually sets as its component. */
function declaredComponent(
  sf: ts.SourceFile,
  node: ts.Node | undefined,
): StoryComponent | undefined {
  if (!node) return;
  if (ts.isStringLiteralLike(node)) return { kind: "literal", name: node.text };
  const members: string[] = [];
  while (ts.isPropertyAccessExpression(node)) {
    if (node.questionDotToken) return;
    members.unshift(node.name.text);
    node = node.expression;
  }
  if (!ts.isIdentifier(node)) return;
  const local = node.text;
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const module = statement.moduleSpecifier.text;
    const bindings = clause.namedBindings;
    if (clause.name?.text === local)
      return { kind: "import", module, name: ["default", ...members].join(".") };
    if (
      bindings &&
      ts.isNamespaceImport(bindings) &&
      bindings.name.text === local &&
      members.length
    )
      return { kind: "import", module, name: members.join(".") };
    if (bindings && ts.isNamedImports(bindings)) {
      const match = bindings.elements.find((spec) => !spec.isTypeOnly && spec.name.text === local);
      if (match)
        return {
          kind: "import",
          module,
          name: [(match.propertyName ?? match.name).text, ...members].join("."),
        };
    }
  }
}

/** Supply the renderer's editable keys before applying meta and story overrides. */
export interface ControlDefaults {
  disabled?: boolean;
  names?: readonly string[];
}

export type ControlSource<Book extends string> = (context: {
  book: Book;
  file: Source;
  component?: StoryComponent;
}) => ControlDefaults | undefined;

export interface Story<Book extends string = string> {
  book: Book;
  id: string;
  owner: string;
  path: string;
  line: number;
  endLine: number;
  title: string;
  name: string;
  /** Static CSF meta.component. A custom renderer may mount something else. */
  component?: StoryComponent;
  play: boolean;
  /** A direct expect, assertion or throw in the play body. Delegated checks
   * are intentionally separate from what can be verified from this file. */
  assertion: boolean;
  controls?: {
    names: string[];
    /** Visible keys supplied by the renderer without an explicit CSF control. */
    generated?: string[];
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

function controls(
  node: ts.Expression,
  { property, meta, fields }: Csf,
  defaults?: ControlDefaults,
): Story["controls"] {
  const local = property(node, "argTypes");
  const shared = property(meta, "argTypes");
  const own = property(property(node, "parameters"), "controls");
  const inherited = property(property(meta, "parameters"), "controls");
  const param = (key: string) => property(own, key) ?? property(inherited, key);
  const disable = param("disable");
  if (
    disable?.kind === ts.SyntaxKind.TrueKeyword ||
    (defaults?.disabled && disable?.kind !== ts.SyntaxKind.FalseKeyword)
  )
    return;
  const generated = new Set(defaults?.names);
  const candidates = new Set([...generated, ...fields(shared), ...fields(local)]);
  if (!candidates.size) return;
  function list(key: string) {
    const values = param(key);
    return values && ts.isArrayLiteralExpression(values) ? values.elements.map(text) : undefined;
  }
  const include = list("include");
  const exclude = list("exclude");
  const names = [...candidates]
    .filter((name) => {
      if ((include && !include.includes(name)) || exclude?.includes(name)) return false;
      const direct = property(local, name);
      const common = property(shared, name);
      const control = property(direct, "control") ?? property(common, "control");
      const disabled =
        property(property(direct, "table"), "disable") ??
        property(property(common, "table"), "disable");
      if (disabled?.kind === ts.SyntaxKind.TrueKeyword) return false;
      if (!control) return generated.has(name);
      generated.delete(name);
      return (
        control.kind !== ts.SyntaxKind.FalseKeyword && control.kind !== ts.SyntaxKind.NullKeyword
      );
    })
    .sort();
  if (!names.length) return;
  const inferred = names.filter((name) => generated.has(name));
  return {
    names,
    ...(inferred.length ? { generated: inferred } : {}),
    render: renderer(property(node, "render") ?? property(meta, "render")),
  };
}

function signatureOf(object: ts.Expression | undefined, sf: ts.SourceFile, printer: ts.Printer) {
  if (!object || !ts.isObjectLiteralExpression(object)) return;
  const semantic = object.properties.filter(
    (p) =>
      !ts.isPropertyAssignment(p) || (text(p.name) !== "name" && p.name.getText(sf) !== "name"),
  );
  const body = ts.factory.updateObjectLiteralExpression(object, semantic);
  return printer.printNode(ts.EmitHint.Expression, body, sf);
}

/** Inspect CSF files as syntax, without importing application modules.
 * The build's index remains authoritative. Unknown metadata is returned to
 * the caller so it can surface gaps or fail a parity check. */
export function storyInventory<Book extends string>(
  files: readonly Source[],
  bookFor: (file: Source) => Book | undefined,
  controlSource?: ControlSource<Book>,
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

    const csf = readCsf(sf, unsupported);
    if (!csf) continue;
    const { title, base } = csf;
    const component = declaredComponent(sf, csf.property(csf.meta, "component"));
    const defaults = controlSource?.({ book, file, component });
    const signatures = new Map<string, string[]>();
    for (const [key, node] of csf.stories) {
      const name = storyNameFromExport(key);
      const id = toId(base, name);

      if (known.has(id)) {
        unsupported.push(file.path + " · duplicate story ID " + id);
        continue;
      }
      known.add(id);
      const play = csf.property(node, "play") ?? csf.property(csf.meta, "play");
      stories.push({
        book,
        id,
        title,
        component,
        name: text(csf.property(node, "name")) ?? name,
        path: file.path,
        owner: file.owner,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        endLine: sf.getLineAndCharacterOfPosition(node.end).line + 1,
        assertion: contains(play, assertion),
        controls: controls(node, csf, defaults),
        play:
          !!play &&
          !(ts.isIdentifier(play) && play.text === "undefined") &&
          play.kind !== ts.SyntaxKind.NullKeyword,
      });

      // A matching AST under a different provider or import can describe a
      // different example. Compare only stories from this file.
      const signature = signatureOf(csf.storyObject(node), sf, printer);
      if (signature === undefined) continue;
      const peers = signatures.get(signature) ?? [];
      peers.push(book + "/" + id);
      signatures.set(signature, peers);
    }
    duplicates.push(...[...signatures.values()].filter((d) => d.length > 1));
  }
  return { stories, duplicates, unsupported, inline: inline.report() };
}
