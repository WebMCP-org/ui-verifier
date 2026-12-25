import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import { propertyName } from "./css.ts";
import { createDiagnostics, dynamic, type Diagnostics } from "./diagnostics.ts";
import { checkComposition, checkInput } from "./element-usage.ts";
import { collectStyles } from "./html-styles.ts";
import type { ElementContract } from "./manifest.ts";
import type { Finding } from "../policy/report.ts";

export interface HtmlOptions {
  subject: string;
  contracts?: ElementContract[];
  /** Published names only. This does not evaluate the cascade. */
  tokens?: string[];
}

export function tokenNames(css: string): string[] {
  const names = new Set<string>();
  postcss.parse(css).walkDecls((decl) => {
    const name = propertyName(decl.prop);
    if (name.startsWith("--")) names.add(name);
  });
  return [...names].sort();
}

const identifier = /^[a-z_][-_.:a-z0-9]*$/i;
type Element = DefaultTreeAdapterTypes.Element;

function* elements(html: string, { unknown }: Diagnostics) {
  if (dynamic.test(html))
    unknown("HTML01", "Render template expressions before checking the resulting document.");
  const parser = /^\s*(?:<!doctype|<html)/i.test(html) ? parse : parseFragment;
  const doc = parser(html, {
    sourceCodeLocationInfo: true,
    onParseError(error) {
      if (error.code !== "missing-doctype")
        unknown("HTML01", "HTML recovery was needed for " + error.code + ".", error.startOffset);
    },
  });
  const pending = [...doc.childNodes].reverse();
  while (pending.length) {
    const node = pending.pop();
    if (!node) break;
    if (!("tagName" in node)) continue;
    yield node;
    for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
  }
}

/** Inspect literal markup only. No scripts, handlers, stylesheets or external resources run. */
export function checkHtml(
  html: string,
  { subject, contracts = [], tokens = [] }: HtmlOptions,
): Finding[] {
  const diagnostics = createDiagnostics(html, subject);
  const { findings, rules, unknown, problem } = diagnostics;
  const tags = new Map(contracts.map((c) => [c.tag, c]));
  const prefixes = new Set(contracts.map((c) => c.tag.split("-")[0]));
  const markup = { elements: 0, attributes: 0, slots: 0 };
  const { styles, finish } = collectStyles(tokens, tags, diagnostics);

  function checkSlot(element: Element, value: string, start: number) {
    const parent = element.parentNode;
    const host = parent && "tagName" in parent ? tags.get(parent.tagName) : undefined;
    if (host) {
      markup.slots++;
      if (!identifier.test(value))
        unknown("HTML01", "This slot name is outside the literal identifier subset.", start);
      else if (!host.slots.includes(value)) problem("slot", value, host.slots, start, host.tag);
    }
  }

  function attributes(element: Element, declared: ElementContract | undefined) {
    const { tagName: tag, attrs, sourceCodeLocation: location } = element;
    for (const { name, value } of attrs) {
      const position = location?.attrs?.[name] ?? location;
      const start = position?.startOffset ?? location?.startOffset ?? 0;
      if (name === "style") {
        const raw = html.slice(start, position?.endOffset);
        styles(value, start + Math.max(0, raw.indexOf(value)), tag);
        continue;
      }
      if (/^[:@.?[(]|^v-|^on/i.test(name) || dynamic.test(value)) {
        unknown("HTML01", "Dynamic attributes or handlers require a rendered observation.", start);
        continue;
      }
      if (name === "slot" && value) checkSlot(element, value, start);
      if (!declared || name.startsWith("data-") || name.startsWith("aria-")) continue;
      markup.attributes++;
      if (!identifier.test(name)) unknown("HTML01", "Unrecognized attribute syntax.", start);
      else checkInput(declared, name, value, start, diagnostics);
    }
  }

  for (const element of elements(html, diagnostics)) {
    const { tagName: tag, sourceCodeLocation: location } = element;
    const offset = location?.startOffset ?? 0;
    if (tag === "script" || tag === "template") {
      unknown(
        "HTML01",
        "Executable or templated markup is outside the static observation. Verify a rendered story.",
        offset,
      );
      continue;
    }
    if (tag === "style") {
      const css = element.childNodes.map((n) => ("value" in n ? n.value : "")).join("");
      styles(css, location?.startTag?.endOffset ?? offset);
    }
    const declared = tags.get(tag);
    if (tag.includes("-")) {
      markup.elements++;
      if (!declared) {
        if (!contracts.length || !prefixes.has(tag.split("-")[0]))
          unknown("HTML01", "Supply a manifest for this element family.", offset);
        else problem("tag", tag, [...tags.keys()], offset);
      }
    }
    if (declared) checkComposition(element, declared, diagnostics);
    attributes(element, declared);
  }
  const { cssBlocks, references } = finish();
  if (!findings.some((f) => f.ruleId === "HTML01"))
    findings.push({
      ...rules.HTML01,
      outcome: markup.elements ? "pass" : "not_applicable",
      coverage: markup,
      summary: markup.elements
        ? "The literal custom-element uses match the supplied declarations."
        : "No custom elements found.",
    });
  if (!findings.some((f) => f.ruleId === "css-comment"))
    findings.push({
      ...rules["css-comment"],
      outcome: cssBlocks ? "pass" : "not_applicable",
      coverage: { blocks: cssBlocks },
      summary: cssBlocks ? "No misplaced HTML comments in literal CSS." : "No literal styles.",
    });
  if (!findings.some((f) => f.ruleId === "CS01"))
    findings.push({
      ...rules.CS01,
      outcome: references ? "pass" : "not_applicable",
      coverage: { references, published: tokens.length },
      summary: references
        ? "The referenced names have declarations."
        : "No literal CSS variable references.",
    });
  return findings;
}
