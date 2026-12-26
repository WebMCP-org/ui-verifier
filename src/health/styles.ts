import postcss from "postcss";
import ts from "typescript";
import { propertyName, sourceLine, variableReferences } from "../markup/css.ts";
import { scriptTokenReads } from "./script-tokens.ts";
import type { Source } from "./source.ts";

type Location = { path: string; line: number };
type Definition = Location & { name: string; value: string };
type AliasSource = Location & { name: string; reachable: boolean };
type Hit = Location & { selector: string };
function names(declaration: postcss.Declaration) {
  const raw = declaration.raws.value?.raw ?? declaration.value;
  return Array.from(variableReferences(raw), ({ name }) => name).filter(
    (name) => name !== undefined,
  );
}

export function sheets(file: Source, inspectScript?: (source: ts.SourceFile) => void) {
  if (file.path.endsWith(".css")) return [{ css: file.text, offset: 0 }];
  const embedded = /\bcss\s*`/.test(file.text);
  const script = inspectScript && /\.[cm]?[jt]sx?$/.test(file.path) && file.text.includes("--");
  if (!embedded && !script) return [];
  const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest);
  if (script && !source.isDeclarationFile) inspectScript(source);
  if (!embedded) return [];
  const styles: { css: string; offset: number }[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isTaggedTemplateExpression(node) &&
      ts.isIdentifier(node.tag) &&
      node.tag.text === "css"
    ) {
      if (!ts.isNoSubstitutionTemplateLiteral(node.template))
        throw new Error("Review dynamic CSS in " + file.path);
      styles.push({
        css: node.template.text,
        offset: source.getLineAndCharacterOfPosition(node.template.getStart(source)).line,
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return styles;
}

// Deliberately conservative. Transparent, currentColor, CSS keywords, zero and
// most unitless numbers do not establish a reusable design-system value by themselves.
function literalKind(prop: string, value: string) {
  if (
    prop === "font-weight" &&
    /^\d+(?:\.\d+)?$/.test(value) &&
    Number(value) >= 1 &&
    Number(value) <= 1000
  )
    return "type";
  const v = value.replace(/url\((?:[^()]|\([^)]*\))*\)|"[^"]*"|'[^']*'|--[\w-]+/gi, " ");
  if (
    /#[\da-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab|lab|lch|color|rgba|hsla)\(|\b(?:black|white)\b/i.test(
      v,
    )
  )
    return "color";
  const dimensions = [...v.matchAll(/(?:^|[^\w.])((?:\d*\.)?\d+)(ms|s|px|rem|em)\b/gi)].filter(
    (m) => Number(m[1]) > 0,
  );
  if (dimensions.some((m) => /s$/i.test(m[0]))) return "motion";
  if (!dimensions.length) return null;
  if (/radius/.test(prop)) return "radius";
  if (/font|letter-spacing|line-height/.test(prop)) return "type";
  if (/margin|padding|gap|inset/.test(prop)) return "spacing";
  if (/border|outline|shadow|stroke/.test(prop)) return "stroke";
  if (/size|width|height|flex-basis/.test(prop)) return "size";
  return "other";
}

function bump(map: Map<string, Set<string>>, name: string, path: string) {
  const paths = map.get(name) ?? new Set<string>();
  map.set(name, paths.add(path));
}
export interface StyleOptions {
  /** Overrides contribute alias edges, but do not declare new public tokens. */
  role(file: Source): "tokens" | "overrides" | "component" | undefined;
  tokenPrefix?: string;
  /** Named JS/TS helpers that read a CSS property, mapped to the zero-based name argument. */
  tokenReaders?: ReadonlyMap<string, number>;
  recipePrefix?: string;
  /** Suggest only base-value matches that the owner considers relevant to this property. */
  tokenFor?(property: string, tokenName: string): boolean;
  /** By default CSS in a tagged template belongs to its own element. */
  scoped?(file: Source): boolean;
}

export function styleInventory(files: readonly Source[], options: StyleOptions) {
  const recipe = (property: string) =>
    !!options.recipePrefix && property.startsWith(options.recipePrefix);
  const scoped = new Set(
    files
      .filter((file) => options.scoped?.(file) ?? !file.path.endsWith(".css"))
      .map((file) => file.path),
  );
  const tokens = new Map<string, Definition>();
  const tokenGraph = new Map<string, Map<string, Location>>();
  const consumers = new Map<string, Set<string>>();
  const uses = new Map<string, number>();
  const definitions: Definition[] = [];
  const blocks = new Map<string, { declarations: number; hits: Hit[] }>();
  const literals = new Map<string, { kind: string; hits: Hit[]; candidates: string[] }>();
  const units = new Map<
    string,
    {
      path: string;
      owner: string;
      declarations: number;
      direct: number;
      overrides: number;
      recipes: number;
      repeated: number;
      literals: number;
      custom: Definition[];
    }
  >();
  function componentUnit(path: string) {
    const unit = units.get(path);
    if (!unit) throw new Error("Missing component stylesheet " + path);
    return unit;
  }
  function reference(name: string, path: string) {
    bump(consumers, name, path);
    uses.set(name, (uses.get(name) ?? 0) + 1);
  }
  const scriptReads = new Map<string, string[]>();
  const all = files.flatMap((file) => {
    const role = options.role(file);
    if (!role) return [];
    function inspect(source: ts.SourceFile) {
      const names: string[] = [];
      scriptTokenReads(source, options.tokenReaders, (name) => names.push(name));
      if (names.length) scriptReads.set(file.path, names);
    }
    return sheets(file, role === "component" ? inspect : undefined).map(({ css, offset }) => ({
      role,
      file,
      offset,
      root: postcss.parse(css, { from: file.path }),
    }));
  });
  for (const { file, root, role, offset } of all) {
    if (role === "component") continue;
    root.walkDecls((d) => {
      const prop = propertyName(d.prop);
      if (!prop.startsWith("--")) return;
      // A public alias can pass through a private property or a theme override.
      if (role === "tokens" && prop.startsWith(options.tokenPrefix ?? "--") && !tokens.has(prop))
        tokens.set(prop, {
          name: prop,
          path: file.path,
          line: sourceLine(d) + offset,
          value: d.value,
        });
      // One example per dependency. The same alias can occur in several
      // themes or read different tokens in its fallback and override.
      for (const name of names(d)) {
        const dependencies = tokenGraph.get(prop) ?? new Map<string, Location>();
        if (!dependencies.has(name))
          dependencies.set(name, { path: file.path, line: sourceLine(d) + offset });
        tokenGraph.set(prop, dependencies);
      }
    });
  }
  const byValue = Map.groupBy(tokens.values(), (token) => token.value);
  for (const {
    file: { path, owner },
    role,
    root,
    offset,
  } of all) {
    if (role !== "component") continue;
    const unit = units.get(path) ?? {
      path,
      owner,
      declarations: 0,
      direct: 0,
      recipes: 0,
      repeated: 0,
      literals: 0,
      overrides: 0,
      custom: [],
    };
    root.walkDecls((d) => {
      const line = sourceLine(d) + offset;
      const prop = propertyName(d.prop);
      unit.declarations++;
      const refs = names(d);
      if (refs.some((name) => tokens.has(name))) unit.direct++;
      if (refs.some(recipe)) unit.recipes++;
      for (const name of refs) reference(name, path);
      if (prop.startsWith("--")) {
        if (tokens.has(prop)) unit.overrides++;
        else definitions.push({ name: prop, path, line, value: d.value });
      }
      const kind = literalKind(prop, d.value);
      if (kind) {
        unit.literals++;
        const key = prop + ": " + d.value;
        const entry = literals.get(key) ?? {
          kind,
          hits: [],
          candidates: (byValue.get(d.value) ?? [])
            .filter((t) => options.tokenFor?.(prop, t.name))
            .map((t) => t.name),
        };
        entry.hits.push({
          path,
          line,
          selector: d.parent?.type === "rule" ? d.parent.selector : "",
        });
        literals.set(key, entry);
      }
    });
    if (unit.declarations) units.set(path, unit);
    root.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && rule.parent.name.endsWith("keyframes")) return;
      const ds = rule.nodes.filter((d) => d.type === "decl");
      if (ds.length < 3 || rule.nodes.some((d) => d.type === "rule" || d.type === "atrule")) return;
      const key = ds
        .map((d) => d.prop + ": " + d.value + (d.important ? " !important" : ""))
        .join("; ");
      const block = blocks.get(key) ?? { declarations: ds.length, hits: [] };
      block.hits.push({ path, line: sourceLine(rule) + offset, selector: rule.selector });
      blocks.set(key, block);
    });
  }

  // A local custom property is unique by file and name. A shadow root owns
  // its own scope, even when an unrelated element also calls a knob --width.
  const local = new Map<string, Definition>();
  const recipes = new Set<string>();
  const shared = new Set<string>();
  const shadows = new Set(
    definitions.filter((d) => scoped.has(d.path)).map((d) => d.path + "#" + d.name),
  );
  const globalNames = new Map<string, Set<string>>();
  for (const d of definitions) {
    if (!scoped.has(d.path)) bump(globalNames, d.name, d.path);
  }
  for (const [name, paths] of consumers) {
    for (const path of paths) {
      if (!shadows.has(path + "#" + name)) bump(globalNames, name, path);
    }
  }
  for (const d of definitions) {
    if (recipe(d.name)) recipes.add(d.name);
    else if (!scoped.has(d.path) && (globalNames.get(d.name)?.size ?? 0) > 1) shared.add(d.name);
    else if (!local.has(d.path + "#" + d.name)) {
      local.set(d.path + "#" + d.name, d);
      componentUnit(d.path).custom.push(d);
    }
  }

  // Scripts contribute token references, never CSS declarations or stylesheet scope.
  for (const [path, names] of scriptReads) {
    for (const name of names) if (tokens.has(name) || tokenGraph.has(name)) reference(name, path);
  }
  const reachable = new Set(consumers.keys());
  for (const token of reachable) {
    for (const child of tokenGraph.get(token)?.keys() ?? []) reachable.add(child);
  }

  // Keep references even in disconnected chains and cycles. Losing them
  // would make an unobserved dependency look safe to remove in isolation.
  const aliasSources = new Map<string, AliasSource[]>();
  for (const [name, dependencies] of tokenGraph) {
    for (const [target, location] of dependencies) {
      if (!tokens.has(target)) continue;
      const sources = aliasSources.get(target) ?? [];
      sources.push({ name, ...location, reachable: reachable.has(name) });
      aliasSources.set(target, sources);
    }
  }
  function acrossFiles(group: { hits: Hit[] }) {
    return new Set(group.hits.map((h) => h.path)).size >= 2;
  }
  const repeated = [...blocks]
    .map(([value, block]) => ({ value, ...block }))
    .filter(acrossFiles)
    .sort((a, b) => b.hits.length - a.hits.length);
  // Count all declarations in the matching rules, including the first
  // occurrence. Only the comparison with another file qualifies a block.
  for (const { declarations, hits } of repeated) {
    for (const { path } of hits) componentUnit(path).repeated += declarations;
  }
  const packages = [...Map.groupBy(units.values(), (f) => f.owner)]
    .map(([owner, files]) => ({
      owner,
      sheets: files.length,
      declarations: files.reduce((n, f) => n + f.declarations, 0),
      tokenReferences: files.reduce((n, f) => n + f.direct, 0),
      recipes: files.reduce((n, f) => n + f.recipes, 0),
      localProperties: files.reduce((n, f) => n + f.custom.length, 0),
      literals: files.reduce((n, f) => n + f.literals, 0),
      repeated: files.reduce((n, f) => n + f.repeated, 0),
      overrides: files.reduce((n, f) => n + f.overrides, 0),
    }))
    .sort((a, b) => b.declarations - a.declarations);
  return {
    packages,
    files: [...units.values()].sort(
      (a, b) => b.custom.length - a.custom.length || b.literals - a.literals,
    ),
    tokens: [...tokens.values()]
      .map((t) => ({
        ...t,
        uses: uses.get(t.name) ?? 0,
        files: consumers.get(t.name)?.size ?? 0,
        paths: [...(consumers.get(t.name) ?? [])],
        reachable: reachable.has(t.name),
        aliasSources: aliasSources.get(t.name) ?? [],
      }))
      .sort((a, b) => b.files - a.files || b.uses - a.uses),
    sharedProperties: [...shared].sort(),
    recipeProperties: [...recipes].sort(),
    repeated,
    literals: [...literals]
      .map(([value, entry]) => ({ value, ...entry }))
      .sort((a, b) => b.hits.length - a.hits.length),
  };
}
