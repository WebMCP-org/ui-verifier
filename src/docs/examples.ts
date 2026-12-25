import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { normalize } from "../policy/revision.ts";
import type { Finding } from "../policy/report.ts";

interface Example {
  file: string;
  line: number;
  margins: number[];
  code: string;
  name: string;
}

/** Only fenced TypeScript within JSDoc is in scope. Keep a mapping back to the original comment. */
function examples(file: string, text: string) {
  const results: Example[] = [];
  for (const match of text.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
    const block = match[0];
    for (const fence of block.matchAll(
      /^[ \t]*\*[ \t]*`{3}(tsx?)[ \t]*\r?\n([\s\S]*?)^[ \t]*\*[ \t]*`{3}/gm,
    )) {
      const [, language, body] = fence;
      if (!language || body === undefined) throw new Error("Missing JSDoc example capture.");
      const code = body.replace(/^[ \t]*\* ?/gm, "");
      const start = text.slice(0, match.index + fence.index);
      const line = start.split("\n").length + 1;
      results.push({
        file,
        line,
        margins: body.split("\n").map((row) => row.match(/^[ \t]*\* ?/)?.[0].length ?? 0),
        code,
        name: file + ".example-" + results.length + "." + language,
      });
    }
  }
  return results;
}

function modules(program: ts.Program, files: string[]) {
  const symbols = new Map<string, string[]>();
  const checker = program.getTypeChecker();
  for (const file of files) {
    const source = program.getSourceFile(file);
    if (!source) throw new Error("Missing example module " + normalize(file));
    const module = checker.getSymbolAtLocation(source);
    if (!module) continue;
    for (const symbol of checker.getExportsOfModule(module)) {
      const candidates = symbols.get(symbol.name) ?? [];
      candidates.push(file);
      symbols.set(symbol.name, candidates);
    }
  }
  return symbols;
}

function exampleSource(example: Example, symbols: Map<string, string[]>) {
  const { file, code } = example;
  // A snippet often omits imports. Prefer the declaring module, then an unambiguous public export.
  const imports = new Map<string, string[]>();
  const tree = ts.createSourceFile(example.name, code, ts.ScriptTarget.Latest, true);
  const locals = new Set<string>();
  function local(node: ts.Node) {
    if (ts.isIdentifier(node)) locals.add(node.text);
    else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node))
      node.elements.forEach((part) => {
        if (ts.isBindingElement(part)) local(part.name);
      });
  }
  for (const statement of tree.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) local(clause.name);
      const names = clause?.namedBindings;
      if (names && ts.isNamedImports(names)) names.elements.forEach((part) => local(part.name));
      else if (names) local(names.name);
    }
    if (ts.isVariableStatement(statement))
      statement.declarationList.declarations.forEach((d) => local(d.name));
    if (ts.isFunctionDeclaration(statement) && statement.name) local(statement.name);
  }
  const used = new Set<string>();
  function visit(node: ts.Node) {
    if (
      ts.isIdentifier(node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      !ts.isJsxAttribute(node.parent)
    )
      used.add(node.text);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  for (const id of used) {
    if (locals.has(id)) continue;
    const owners = symbols.get(id);
    const owner = owners?.includes(file) ? file : owners?.length === 1 ? owners[0] : undefined;
    const target = owner
      ? "./" + relative(dirname(file), owner).split(sep).join("/")
      : id === "useState" || id === "useRef"
        ? "react"
        : undefined;
    if (!target) continue;
    const ids = imports.get(target) ?? [];
    ids.push(id);
    imports.set(target, ids);
  }
  const prefix = locals.has("React") ? [] : ['import * as React from "react";'];
  for (const [target, names] of imports)
    prefix.push("import { " + names.join(", ") + " } from " + JSON.stringify(target) + ";");
  // Treat a bare block of adjacent JSX examples as children of the same fragment.
  const wrap = /^\s*(?:\/\/[^\n]*\n\s*)*</.test(code);
  if (wrap) prefix.push("<>");
  return { source: prefix.join("\n") + "\n" + code + (wrap ? "</>" : ""), offset: prefix.length };
}

/** Static examples use the same compiler and module resolver as the library, with no injected values or evaluation. */
export function checkExamples(tsconfig: string, publicModules: string[]): Finding[] {
  const path = resolve(tsconfig);
  const config = ts.readConfigFile(path, (file) => ts.sys.readFile(file));
  if (config.error) throw new Error("Cannot read the TypeScript project.");
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(path));
  if (parsed.errors.length) throw new Error("Invalid TypeScript project for examples.");
  const options = {
    ...parsed.options,
    noEmit: true,
    noUnusedLocals: false,
    noUnusedParameters: false,
    allowImportingTsExtensions: true,
  };
  const files = publicModules.map((file) => resolve(file));
  const program = ts.createProgram(files, options);
  const symbols = modules(program, files);
  const virtual = new Map<string, { source: string; offset: number }>();
  const blocks = files.flatMap((file) => {
    const source = program.getSourceFile(file);
    if (!source) throw new Error("Missing example source " + normalize(file));
    return examples(file, source.text);
  });
  if (!blocks.length)
    return [
      {
        subject: normalize(path),
        ruleId: "examples",
        scope: "Fenced JSDoc",
        method: "source",
        outcome: "unknown",
        summary: "No examples found.",
        reason: "Supply public modules with fenced ts or tsx examples.",
      },
    ];
  for (const block of blocks) virtual.set(block.name, exampleSource(block, symbols));
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  host.readFile = (file) => virtual.get(file)?.source ?? read(file);
  const docs = ts.createProgram([...virtual.keys(), ...files], options, host, program);
  return blocks.map((block) => {
    const file = docs.getSourceFile(block.name);
    const example = virtual.get(block.name);
    if (!file || !example) throw new Error("Missing generated example " + block.name);
    const { offset } = example;
    const issues = [
      ...docs.getSyntacticDiagnostics(file),
      ...docs.getSemanticDiagnostics(file),
    ].map((issue) => {
      const { line, character } = file.getLineAndCharacterOfPosition(issue.start ?? 0);
      return {
        code: "TS" + issue.code,
        line: block.line + Math.max(0, line - offset),
        column: character + 1 + (block.margins[line - offset] ?? 0),
        unresolved: line < offset || [2304, 2552, 18004, 7006, 7031].includes(issue.code),
      };
    });
    const partial = /…\s*(?:\/?>|})|\.\.\.\s*}/.test(block.code);
    const primary = issues.find((issue) => !issue.unresolved) ?? issues[0];
    const common = {
      ruleId: "examples",
      method: "source",
      subject: normalize(block.file),
      scope: "TypeScript " + ts.version + " JSDoc example at line " + block.line,
      source: { line: primary?.line ?? block.line, column: primary?.column ?? 1 },
      assumptions: [
        "React and unique public names may be imported implicitly. Adjacent JSX is checked in a fragment. No runtime behavior is inferred.",
      ],
      coverage: { examples: 1, diagnostics: issues.length },
    } as const;
    if (/@ts-(?:nocheck|ignore|expect-error)\b/.test(block.code))
      return {
        ...common,
        outcome: "unknown",
        summary: "Example suppresses compiler checks.",
        reason: "Remove the diagnostic suppression and check the example directly.",
      };
    if (partial || primary?.unresolved || !block.code.trim())
      return {
        ...common,
        outcome: "unknown",
        summary: "Example needs additional context.",
        reason: partial
          ? "Replace omitted syntax with a complete typed example."
          : "Supply the missing import, application data or typed callback.",
        witness: { issues },
      };
    if (primary)
      return {
        ...common,
        outcome: "fail",
        summary: primary.code + " in a public example.",
        expected: "Well-typed usage against current exports",
        observed: issues.map((d) => d.code + " at " + d.line + ":" + d.column).join(", "),
        witness: { issues },
      };
    return {
      ...common,
      outcome: "pass",
      summary: "TypeScript accepted the example against current exports.",
    };
  });
}
