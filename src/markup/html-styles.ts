import postcss from "postcss";
import { tokenize, TokenType } from "@csstools/css-tokenizer";
import { propertyName, variableReferences } from "./css.ts";
import type { ElementContract } from "./manifest.ts";
import { dynamic, type Diagnostics } from "./diagnostics.ts";

// Declarations can appear after a reference. Collect across inline styles and
// style blocks, then resolve names once the entire document has been visited.
export function collectStyles(
  tokens: string[],
  tags: ReadonlyMap<string, ElementContract>,
  { findings, unknown, problem, position, rules }: Diagnostics,
) {
  const published = new Set(tokens);
  const variables: { name: string; offset: number; fallback: boolean; documented: boolean }[] = [];
  const local = new Set<string>();
  let cssBlocks = 0;
  function styles(css: string, offset: number, inlineHost?: string) {
    if (dynamic.test(css)) {
      unknown("CS01", "Use rendered CSS instead of interpolation.", offset);
      unknown("css-comment", "Check the CSS after interpolation.", offset);
      return;
    }
    // CSS permits old HTML wrappers around a top-level stylesheet. Inside a
    // declaration block the same tokens can swallow the next rule.
    cssBlocks++;
    let depth = inlineHost ? 1 : 0;
    for (const [kind, , start] of tokenize({ css })) {
      if (kind === TokenType.OpenCurly) depth++;
      else if (kind === TokenType.CloseCurly) depth--;
      else if (kind === TokenType.CDO && depth > 0) {
        findings.push({
          ...rules["css-comment"],
          outcome: "fail",
          summary: "An HTML comment inside a CSS rule can invalidate the following declaration.",
          observed: "<!--",
          expected: "A CSS comment or no comment",
          source: position(offset + start),
          witness: { kind: "comment", name: "<!--" },
        });
      }
    }
    try {
      const root = postcss.parse(css);
      root.walkAtRules("import", () => {
        unknown("CS01", "External CSS is outside this HTML observation.", offset);
      });
      root.walkDecls((decl) => {
        const property = propertyName(decl.prop);
        if (property.startsWith("--")) local.add(property);
        if (!decl.value.includes("(")) return;
        const raw = decl.raws.value?.raw ?? decl.value;
        const start =
          offset +
          (decl.source?.start?.offset ?? 0) +
          decl.prop.length +
          (decl.raws.between?.length ?? 1);
        for (const { name, offset: index, fallback } of variableReferences(raw)) {
          if (!name) {
            unknown("CS01", "Malformed or dynamic variable name.", start + index);
            continue;
          }
          // A CEM custom property belongs to its element. Match a literal host
          // or a nested rule below it, never an arbitrary selector containing
          // the tag name or a declaration in an unrelated component.
          let documented = inlineHost ? tags.get(inlineHost)?.cssProperties.includes(name) : false;
          for (
            let parent = decl.parent;
            parent && !documented;
            parent = parent.type === "root" ? undefined : parent.parent
          ) {
            if (parent.type !== "rule") continue;
            documented = parent.selectors.every((selector) => {
              const tag = /^([a-z][\w-]*)(?=[.#:[\s>]|$)/iu.exec(selector.trim())?.[1];
              return tag && tags.get(tag.toLowerCase())?.cssProperties.includes(name);
            });
          }
          variables.push({
            name,
            documented: Boolean(documented),
            offset: start + index,
            fallback,
          });
        }
      });
    } catch {
      unknown("CS01", "CSS could not be parsed. Supply complete literal declarations.", offset);
    }
  }
  function finish() {
    for (const ref of variables) {
      if (published.has(ref.name) || local.has(ref.name) || ref.documented) continue;
      if (!tokens.length) unknown("CS01", "Supply the published token stylesheet.", ref.offset);
      else if (ref.fallback)
        unknown(
          "CS01",
          "The undeclared primary name has a fallback. Confirm the fallback is intentional.",
          ref.offset,
        );
      else problem("token", ref.name, tokens, ref.offset);
    }
    return { cssBlocks, references: variables.length };
  }
  return { styles, finish };
}
