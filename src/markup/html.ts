import { isCount, isRecord, records } from "../json.ts";
import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import { tokenize, TokenType } from "@csstools/css-tokenizer";
import { propertyName, variableReferences } from "./css.ts";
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

const globals = new Set(
  "id class style slot role title lang dir hidden inert part exportparts tabindex contenteditable draggable accesskey autocapitalize autofocus translate spellcheck popover inputmode enterkeyhint nonce itemid itemprop itemref itemscope itemtype is".split(
    " ",
  ),
);
const identifier = /^[a-z_][-_.:a-z0-9]*$/i;
const dynamic = /\{\{|\$\{|<%|<\?|\[\[|\{%/;

function nearest(name: string, choices: string[]) {
  if (name.length > 150) return;
  let distance = Math.min(4, Math.ceil(name.length / 3));
  let correction: string | undefined;
  for (const value of choices) {
    if (Math.abs(name.length - value.length) > distance) continue;
    let row = Array.from({ length: value.length + 1 }, (_, n) => n);
    for (let i = 1; i <= name.length; i++) {
      const next = [i];
      for (let j = 1; j <= value.length; j++)
        next.push(
          Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(value[j - 1] !== name[i - 1])),
        );
      row = next;
    }
    const cost = row[value.length];
    if (cost <= distance) {
      correction = value;
      distance = cost - 1;
    }
  }
  return correction;
}

/** Inspect literal markup only. No scripts, handlers, stylesheets or external resources run. */
export function checkHtml(
  html: string,
  { subject, contracts = [], tokens = [] }: HtmlOptions,
): Finding[] {
  const findings: Finding[] = [];
  const tags = new Map(contracts.map((c) => [c.tag, c]));
  const prefixes = new Set(contracts.map((c) => c.tag.split("-")[0]));
  const published = new Set(tokens);
  const variables: { name: string; offset: number; fallback: boolean; documented: boolean }[] = [];
  const local = new Set<string>();
  const markup = { elements: 0, attributes: 0, slots: 0 };
  const rules = {
    HTML01: {
      ruleId: "HTML01",
      scope: "static custom-element use",
      subject,
      method: "source",
      assumptions: [
        "Supplied manifests describe the approved element families. Global, ARIA and data attributes are allowed. Boolean inputs follow presence semantics. Only closed string unions are exhaustive.",
      ],
    },
    "css-comment": {
      ruleId: "css-comment",
      method: "source",
      scope: "literal CSS declaration blocks",
      subject,
    },
    CS01: {
      ruleId: "CS01",
      scope: "literal CSS variable references",
      subject,
      method: "source",
      assumptions: [
        "Published names, local declarations and documented host properties. A declaration does not establish resolution in every theme.",
      ],
    },
  } as const;
  function position(offset: number) {
    const prefix = html.slice(0, offset);
    return { line: prefix.split("\n").length, column: offset - prefix.lastIndexOf("\n") };
  }
  function unknown(ruleId: keyof typeof rules, reason: string, offset = 0) {
    if (findings.some((f) => f.reason === reason && f.ruleId === ruleId)) return;
    findings.push({
      ...rules[ruleId],
      outcome: "unknown",
      reason,
      summary: "Static coverage is incomplete.",
      source: position(offset),
    });
  }
  function problem(
    kind: "tag" | "attribute" | "slot" | "token",
    name: string,
    allowed: string[],
    offset: number,
    host?: string,
  ) {
    const rule = kind === "token" ? rules.CS01 : rules.HTML01;
    const correction = nearest(name, allowed);
    const noun = host ? " on " + host : "";
    findings.push({
      ...rule,
      outcome: "fail",
      summary:
        "Unknown " +
        kind +
        " " +
        name +
        noun +
        ". " +
        (correction ? "Try " + correction + "." : "Choose a declared " + kind + "."),
      source: position(offset),
      witness: { kind, name, host, correction },
      observed: name,
      expected: correction ?? "A declared " + kind,
    });
  }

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

  type Element = DefaultTreeAdapterTypes.Element;
  function misuse(
    kind: "choice" | "property" | "boolean" | "conflict" | "child",
    host: string,
    name: string,
    offset: number,
    summary: string,
    correction: string,
    allowed?: string[],
  ) {
    findings.push({
      ...rules.HTML01,
      outcome: "fail",
      summary,
      expected: correction,
      source: position(offset),
      // Keep literal input data out of diagnostics. Repairs use public names.
      witness: { kind, name, host, correction, ...(allowed && { allowed }) },
    });
  }

  function checkComposition(element: Element, contract: ElementContract) {
    const { attrs, sourceCodeLocation: location, childNodes } = element;
    const tag = contract.tag;
    const offset = location?.startOffset ?? 0;
    for (const child of contract.requiredChildren) {
      if (childNodes.some((n) => "tagName" in n && n.tagName === child)) continue;
      if (
        childNodes.some(
          (n) =>
            ("value" in n && dynamic.test(n.value)) ||
            ("tagName" in n && ["script", "template", "slot"].includes(n.tagName)),
        )
      ) {
        unknown("HTML01", "Verify the required children after the template renders.", offset);
        continue;
      }
      const correction = "<" + child + "></" + child + ">";
      misuse(
        "child",
        tag,
        child,
        offset,
        tag + " requires a direct " + child + " child. Add " + correction + " with its content.",
        correction,
      );
    }
    for (const pair of contract.exclusiveAttributes) {
      if (
        !pair.every(({ attribute, value }) =>
          attrs.some(
            (a) =>
              a.name === attribute &&
              !dynamic.test(a.value) &&
              (value === undefined || a.value === value),
          ),
        )
      )
        continue;
      const [first, second] = pair.map(
        (c) => c.attribute + (c.value === undefined ? "" : "=" + c.value),
      );
      const name = pair[1].attribute;
      const correction = "Remove " + name;
      misuse(
        "conflict",
        tag,
        name,
        location?.attrs?.[name]?.startOffset ?? offset,
        tag +
          " cannot use " +
          first +
          " together with " +
          second +
          ". " +
          correction +
          " or remove " +
          pair[0].attribute +
          ".",
        correction,
      );
    }
  }

  function checkInput(contract: ElementContract, name: string, value: string, start: number) {
    const tag = contract.tag;
    const input = contract.inputs.find((i) => i.attribute === name);
    if (!input) {
      if (globals.has(name) || contract.attributes.includes(name)) return;
      const prop = contract.inputs.find((i) => !i.attribute && i.property.toLowerCase() === name);
      if (prop) {
        const correction = "element." + prop.property + " = value";
        misuse(
          "property",
          tag,
          name,
          start,
          tag +
            " requires the host to bind the " +
            prop.property +
            " property. Remove the string attribute and use " +
            correction +
            ".",
          correction,
        );
      } else problem("attribute", name, contract.attributes, start, tag);
      return;
    }
    if (input.boolean && /^(false|off|0|no)$/i.test(value.trim())) {
      const correction =
        input.initial === "true" ? "Set element." + input.property + " = false" : "Remove " + name;
      misuse(
        "boolean",
        tag,
        name,
        start,
        "The presence of " +
          name +
          " sets " +
          tag +
          "." +
          input.property +
          " to true, even with a false-like string. " +
          correction +
          " to turn it off.",
        correction,
      );
    }
    const choices = input.choices;
    if (choices && !choices.includes(value)) {
      const initial = choices.find(
        (s) => input.initial === '"' + s + '"' || input.initial === "'" + s + "'",
      );
      const correction = name + '="' + (nearest(value, choices) ?? initial ?? choices[0]) + '"';
      misuse(
        "choice",
        tag,
        name,
        start,
        tag +
          " accepts " +
          choices.map((s) => JSON.stringify(s)).join(", ") +
          " for " +
          name +
          ". Try " +
          correction +
          ".",
        correction,
        choices,
      );
    }
  }

  function visit(element: Element) {
    const { tagName: tag, attrs, sourceCodeLocation: location } = element;
    const offset = location?.startOffset ?? 0;
    if (tag === "script" || tag === "template") {
      unknown(
        "HTML01",
        "Executable or templated markup is outside the static observation. Verify a rendered story.",
        offset,
      );
      return;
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
    if (declared) checkComposition(element, declared);
    for (const { name, value } of attrs) {
      const position = location?.attrs?.[name] ?? location;
      const start = position?.startOffset ?? offset;
      if (name === "style") {
        const raw = html.slice(start, position?.endOffset);
        styles(value, start + Math.max(0, raw.indexOf(value)), tag);
        continue;
      }
      if (/^[:@.?[(]|^v-|^on/i.test(name) || dynamic.test(value)) {
        unknown("HTML01", "Dynamic attributes or handlers require a rendered observation.", start);
        continue;
      }
      if (name === "slot" && value) {
        const parent = element.parentNode;
        const host = parent && "tagName" in parent ? tags.get(parent.tagName) : undefined;
        if (host) {
          markup.slots++;
          if (!identifier.test(value))
            unknown("HTML01", "This slot name is outside the literal identifier subset.", start);
          else if (!host.slots.includes(value)) problem("slot", value, host.slots, start, host.tag);
        }
      }
      if (!declared || name.startsWith("data-") || name.startsWith("aria-")) continue;
      markup.attributes++;
      if (!identifier.test(name)) unknown("HTML01", "Unrecognized attribute syntax.", start);
      else checkInput(declared, name, value, start);
    }
  }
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
    visit(node);
    for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
  }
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
      outcome: variables.length ? "pass" : "not_applicable",
      coverage: { references: variables.length, published: tokens.length },
      summary: variables.length
        ? "The referenced names have declarations."
        : "No literal CSS variable references.",
    });
  return findings;
}

function spanOf(labels: unknown) {
  if (labels === undefined) return;
  if (!records(labels)) throw new Error("Expected Oxlint diagnostic labels.");
  const span = labels[0]?.span;
  if (span === undefined) return;
  if (
    !isRecord(span) ||
    !isCount(span.line) ||
    !isCount(span.column) ||
    !isCount(span.offset) ||
    !isCount(span.length)
  )
    throw new Error("Expected an Oxlint diagnostic position.");
  return { line: span.line, column: span.column, offset: span.offset, length: span.length };
}

/** Reuse the linter's evidence. Messages and source excerpts can contain user values. */
export function importOxlint(
  json: string,
  normalize = (path: string) => path.replaceAll("\\", "/"),
): Finding[] {
  const value: unknown = JSON.parse(json);
  if (!isRecord(value) || !records(value.diagnostics))
    throw new Error("Expected Oxlint JSON diagnostics.");
  const findings = new Map<string, Finding>();
  for (const entry of value.diagnostics) {
    const code = entry.code ?? "parse";
    if (
      typeof entry.filename !== "string" ||
      typeof entry.severity !== "string" ||
      typeof code !== "string"
    )
      throw new Error("Expected an Oxlint diagnostic with a filename and severity.");
    const subject = normalize(entry.filename);
    const span = spanOf(entry.labels);
    const key = JSON.stringify([
      subject,
      code,
      span?.offset,
      span?.length,
      span?.line,
      span?.column,
    ]);
    findings.set(key, {
      ruleId: "oxlint",
      scope: "imported diagnostics",
      method: "source",
      subject,
      outcome: "fail",
      summary: "Oxlint reported " + code + ". Inspect the original diagnostic.",
      ...(span && { source: { line: span.line, column: span.column } }),
      witness: { origin: "oxlint", code, severity: entry.severity },
    });
  }
  return [...findings.values()];
}
