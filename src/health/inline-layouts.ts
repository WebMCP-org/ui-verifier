import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import ts from "typescript";

type Target = { path: string; line: number; selector: string };
type Declaration = [string, string];
const layout =
  /^(?:display|position|box-sizing|(?:min-|max-)?(?:width|height|inline-size|block-size)|(?:align|justify|place)-(?:content|items|self)|(?:column-|row-)?gap|(?:padding|margin|inset|grid|flex|overflow)(?:-[a-z-]+)?)$/;

// Preserve order. Reordering a longhand and a shorthand can change the result.
// Only compare complete literal layouts. Dynamic values need rendered evidence.
function jsxValues(object: ts.ObjectLiteralExpression) {
  const pairs: Declaration[] = [];
  for (const prop of object.properties) {
    if (
      !ts.isPropertyAssignment(prop) ||
      !(ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) ||
      !ts.isStringLiteralLike(prop.initializer)
    )
      return;
    pairs.push([
      prop.name.text.replace(/[A-Z]/g, (part) => "-" + part.toLowerCase()),
      prop.initializer.text.trim(),
    ]);
  }
  return pairs;
}

function htmlValues(text: string) {
  try {
    const pairs: Declaration[] = [];
    for (const node of postcss.parse(text, { from: undefined }).nodes) {
      if (node.type === "comment") continue;
      if (node.type !== "decl" || node.important) return;
      pairs.push([node.prop.toLowerCase(), node.value.trim()]);
    }
    return pairs;
  } catch (error) {
    if (!(error instanceof postcss.CssSyntaxError)) throw error;
    return;
  }
}

/** Look for repeated declarations in CSF source without executing the story.
 * The scope is direct JSX object literals and static html templates. */
export function inlineLayouts() {
  const groups = new Map<string, { value: string; hits: Target[] }>();
  let checked = 0;
  function add(declarations: Declaration[] | undefined, hit: Target) {
    if (
      !declarations ||
      declarations.length < 2 ||
      !declarations.every(
        ([property, value]) =>
          layout.test(property) && value.length > 0 && !/[;{}]|url\s*\(/i.test(value),
      )
    )
      return;
    const value = declarations.map(([property, value]) => property + ": " + value).join("; ");
    const group = groups.get(value) ?? { value, hits: [] };
    group.hits.push(hit);
    groups.set(value, group);
    checked++;
  }
  function scan(file: ts.SourceFile) {
    if (!file.text.includes("style")) return;
    const path = file.fileName;
    const position = (node: ts.Node) =>
      file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

    function html(node: DefaultTreeAdapterTypes.Node, base: number) {
      if ("tagName" in node) {
        const style = node.attrs.find((attr) => attr.name === "style");
        const line = node.sourceCodeLocation?.attrs?.style?.startLine;
        if (style && line)
          add(htmlValues(style.value), { path, line: base + line - 1, selector: node.tagName });
      }
      if ("childNodes" in node) for (const child of node.childNodes) html(child, base);
    }
    function visit(node: ts.Node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        for (const attr of node.attributes.properties) {
          if (
            !ts.isJsxAttribute(attr) ||
            attr.name.getText(file) !== "style" ||
            !attr.initializer ||
            !ts.isJsxExpression(attr.initializer)
          )
            continue;
          const expression = attr.initializer.expression;
          if (expression && ts.isObjectLiteralExpression(expression))
            add(jsxValues(expression), {
              path,
              line: position(attr),
              selector: node.tagName.getText(file),
            });
        }
      }
      if (
        ts.isTaggedTemplateExpression(node) &&
        ts.isIdentifier(node.tag) &&
        node.tag.text === "html" &&
        ts.isNoSubstitutionTemplateLiteral(node.template) &&
        node.template.text.includes("style")
      ) {
        html(
          parseFragment(node.template.text, { sourceCodeLocationInfo: true }),
          position(node.template),
        );
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  return {
    scan,
    report: () => ({
      checked,
      repeated: [...groups.values()]
        .filter((group) => group.hits.length >= 2)
        .sort((a, b) => b.hits.length - a.hits.length || a.value.localeCompare(b.value)),
    }),
  };
}
