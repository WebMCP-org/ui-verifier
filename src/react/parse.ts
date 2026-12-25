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
