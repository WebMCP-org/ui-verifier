import type { Node } from "postcss";
import { tokenize, TokenType } from "@csstools/css-tokenizer";

/** CSS function names ignore case. Custom property names preserve it.
 * Tokenization skips string contents and decodes escapes in identifiers. */
export function* variableReferences(css: string) {
  if (!css.includes("(")) return;
  const parts = tokenize({ css }).filter(
    (part) => part[0] !== TokenType.Whitespace && part[0] !== TokenType.Comment,
  );
  for (const [i, part] of parts.entries()) {
    if (part[0] !== TokenType.Function || part[4].value.toLowerCase() !== "var") continue;
    const key = parts[i + 1];
    const name =
      key?.[0] === TokenType.Ident && key[4].value.startsWith("--") ? key[4].value : undefined;
    yield {
      name,
      offset: name && key ? key[2] : part[2],
      fallback: parts[i + 2]?.[0] === TokenType.Comma,
    };
  }
}

export function propertyName(raw: string) {
  if (!raw.includes("\\")) return raw;
  const [first] = tokenize({ css: raw });
  return first?.[0] === TokenType.Ident ? first[4].value : raw;
}

/** A generated node has no trustworthy file location. Never attribute it to line one. */
export function sourceLine(node: Node): number {
  const line = node.source?.start?.line;
  if (!line) throw new Error("A CSS node is missing its source location.");
  return line;
}
