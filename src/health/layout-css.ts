import postcss from "postcss";
import { tokenize, TokenType as T, type CSSToken } from "@csstools/css-tokenizer";
import { propertyName, sourceLine, variableReferences } from "../markup/css.ts";
import type { Source } from "./source.ts";
import type { LayoutOptions, ReportLayout } from "./layout.ts";

const inset = /^(?:(?:padding|margin)-)?(?:top|right|bottom|left)$/;
const size = /^(?:min-|max-)?(?:width|height)$/;
const grid = /^grid(?:-template|-(?:template|auto)-(?:columns|rows))?$/;
const length =
  /^(?:(?:padding|margin|inset)(?:-(?:block|inline)(?:-start|-end)?)?|(?:column-|row-)?gap|(?:min-|max-)?(?:block|inline)-size|flex-basis)$/;

function parts(raw: string) {
  return tokenize({ css: raw }).filter(
    (p) => p[0] !== T.Whitespace && p[0] !== T.Comment && p[0] !== T.EOF,
  );
}
function dimension(part: CSSToken | undefined) {
  return part?.[0] === T.Dimension ? part[4].value + part[4].unit.toLowerCase() : undefined;
}
function singleLength(raw: string) {
  const p = parts(raw);
  return p.length === 1 ? dimension(p[0]) : undefined;
}

function comment(node: postcss.Node) {
  const prev = node.prev();
  if (prev?.type !== "comment") return "";
  // A trailing comment on the previous declaration does not qualify the next.
  if (
    prev.prev()?.source?.end?.line === prev.source?.start?.line &&
    prev.source?.end?.line !== node.source?.start?.line
  )
    return "";
  return prev.text;
}
function selector(node: postcss.Node) {
  const names: string[] = [];
  for (let p = node.parent; p; p = p.parent)
    if (p instanceof postcss.Rule) names.unshift(p.selector);
  return names.join(" ").replace(/\s+/g, " ");
}

function checkBreakpoint(
  file: Pick<Source, "path" | "text">,
  point: NonNullable<LayoutOptions["breakpoint"]>,
  report: ReportLayout,
) {
  const matches: { value: string; line: number }[] = [];
  postcss.parse(file.text, { from: file.path }).walkDecls((d) => {
    if (propertyName(d.prop) === point.token)
      matches.push({ value: d.value.trim(), line: sourceLine(d) });
  });
  if (!matches.length) matches.push({ value: "(missing)", line: 1 });
  const drift = matches.filter((m) => singleLength(m.value) !== singleLength(point.value));
  for (const m of drift)
    report(
      m.line,
      "break-compact-lockstep",
      "violation",
      point.token + " is " + m.value + " but the shared container query uses " + point.value,
      m.value,
    );
  return drift[0]?.value;
}

function query(
  node: postcss.AtRule,
  options: LayoutOptions,
  drift: string | undefined,
  report: ReportLayout,
) {
  const kind = node.name.toLowerCase();
  if (kind !== "media" && kind !== "container") return;
  const tokens = parts(node.params);
  const physical = tokens.some(
    (p, i) =>
      p[0] === T.Ident &&
      /^(min-|max-)?width$/i.test(p[4].value) &&
      tokens[i + 1]?.[0] !== T.OpenParen,
  );
  const excerpt = "@" + kind + " " + node.params;
  const line = sourceLine(node);
  if (kind === "media") {
    if (physical)
      report(
        line,
        "viewport-media",
        "review",
        "Consider querying the component container instead of the viewport",
        excerpt,
      );
    return;
  }
  if (physical)
    report(
      line,
      "container-physical",
      "violation",
      "Use inline-size for the container width",
      excerpt,
    );
  const point = options.breakpoint;
  if (!point) return;
  for (const token of tokens) {
    const value = dimension(token);
    if (!value) continue;
    if (value === singleLength(point.value)) {
      if (drift)
        report(
          line,
          "break-compact-lockstep",
          "violation",
          value + " container query differs from " + point.token + " (" + drift + ")",
          excerpt,
        );
    } else if (
      !comment(node).includes(point.token) &&
      token[0] === T.Dimension &&
      /^(?:rem|em|px)$/i.test(token[4].unit)
    ) {
      report(
        line,
        "local-breakpoint",
        "review",
        "Local " + value + " breakpoint differs from " + point.value + " (" + point.token + ")",
        excerpt,
      );
    }
  }
}

// A nested minmax protects only its own argument. One track may use the
// shared token while a sibling track in the same repeat still needs review.
function tracks(
  tokens: CSSToken[],
  token: string | undefined,
  line: number,
  value: string,
  report: ReportLayout,
) {
  const calls: string[] = [];
  for (const [i, p] of tokens.entries()) {
    if (p[0] === T.OpenParen) calls.push("");
    if (p[0] === T.CloseParen) calls.pop();
    if (p[0] === T.Function) {
      const name = p[4].value.toLowerCase();
      calls.push(name);
      const zero = tokens[i + 1];
      if (
        token &&
        name === "minmax" &&
        zero?.[0] === T.Number &&
        zero[4].value === 0 &&
        tokens[i + 2]?.[0] === T.Comma &&
        dimension(tokens[i + 3]) === "1fr" &&
        tokens[i + 4]?.[0] === T.CloseParen
      ) {
        report(
          line,
          "track-fill",
          "violation",
          "Replace minmax(0, 1fr) with var(" + token + ")",
          value,
        );
      }
    }
    if (dimension(p) === "1fr" && !calls.includes("minmax"))
      report(
        line,
        "bare-1fr",
        "review",
        "A 1fr track can grow past its container. Check its minimum size",
        value,
      );
  }
}

/** Parse a static value once, whether it came from a CSS declaration or
 * a JSX style. CSS-only checks such as selector ownership stay separate. */
export function layoutValue(
  prop: string,
  value: string,
  track: string | undefined,
  line: number,
  report: ReportLayout,
) {
  const tokens = parts(value);
  if (grid.test(prop)) tracks(tokens, track, line, value, report);
  if (tokens.some((token) => dimension(token) === "100vw"))
    report(
      line,
      "viewport-100vw",
      "violation",
      "100vw can exceed the available width when a scrollbar is present",
      prop + ": " + value,
    );
  return tokens;
}

function fillRule(node: postcss.Rule, name: string, recipe: string, report: ReportLayout) {
  const values = new Map<string, string>();
  for (const d of node.nodes)
    if (d.type === "decl") values.set(propertyName(d.prop).toLowerCase(), d.value);
  const line = sourceLine(node);
  for (const [inline, block] of [
    ["inline-size", "block-size"],
    ["width", "height"],
  ] as const) {
    if (values.get(inline) !== "100%" || values.get(block) !== "100%") continue;
    if (
      values.get("min-" + inline) === "0" &&
      values.get("min-" + block) === "0" &&
      !comment(node)
        .toLowerCase()
        .includes("not " + recipe.toLowerCase())
    ) {
      report(
        line,
        "fill-host-duplicate",
        "review",
        "Rule repeats the sizing contract of " + recipe,
        node.selector,
      );
    }
    if (node.selectors.includes("." + name)) return line;
  }
}

const isLayoutProperty = (prop: string) =>
  grid.test(prop) || length.test(prop) || size.test(prop) || inset.test(prop);

type LayoutLength = NonNullable<LayoutOptions["lengths"]>[number];

/** A 16rem rail and a 16rem height cap can have unrelated owners. Resolve the
 * dimension and property together, and reject overlapping roles before scanning. */
function lengthLookup(rules: readonly LayoutLength[] = []) {
  const index = new Map<string, LayoutLength[]>();
  for (const { properties, ...rule } of rules) {
    const scope = properties?.map((prop) => prop.trim().toLowerCase());
    if (scope && (!scope.length || scope.some((prop) => !isLayoutProperty(prop)))) {
      throw new Error("Expected layout properties for " + rule.token);
    }
    for (const raw of rule.lengths) {
      const key = singleLength(raw);
      if (!key) throw new Error("Expected a CSS dimension for " + rule.token);
      const candidates = index.get(key) ?? [];
      const prior = candidates.find(
        (other) =>
          other.token !== rule.token &&
          (!scope || !other.properties || other.properties.some((prop) => scope.includes(prop))),
      );
      if (prior)
        throw new Error(
          "Ambiguous layout dimension " + key + " for " + prior.token + " and " + rule.token,
        );
      candidates.push({ ...rule, properties: scope });
      index.set(key, candidates);
    }
  }
  return (value: string, prop: string) =>
    index.get(value)?.findLast((rule) => !rule.properties || rule.properties.includes(prop));
}

export function prepareLayoutCss(
  files: readonly Source[],
  options: LayoutOptions,
  reporter: (source: Pick<Source, "path">) => ReportLayout,
) {
  const point = options.breakpoint;
  if (point && !singleLength(point.value))
    throw new Error("Expected a CSS dimension for " + point.token);
  let drift: string | undefined;
  if (point?.definitionPath) {
    const path = point.definitionPath;
    const source = files.find((f) => f.path === path) ?? { path, text: "" };
    drift = checkBreakpoint(source, point, reporter(source));
  }
  const findLength = lengthLookup(options.lengths);
  return function auditCss(
    file: Source,
    css: string,
    name: string | undefined,
    report: ReportLayout,
  ) {
    const root = postcss.parse(css, { from: file.path });
    let candidate: number | undefined;
    root.walkAtRules((node) => query(node, options, drift, report));
    if (options.fillHost && name) {
      const { recipe } = options.fillHost;
      root.walkRules((node) => {
        candidate = fillRule(node, name, recipe, report) ?? candidate;
      });
    }
    root.walkDecls((node) => {
      const key = propertyName(node.prop);
      const prop = key.startsWith("--") ? key : key.toLowerCase();
      const line = sourceLine(node);
      const parent = selector(node);
      const note = comment(node);
      if (inset.test(prop) || size.test(prop)) {
        // Coordinate pairs often share one explanation above the rule. A
        // declaration's own note takes precedence. Do not walk ancestors.
        const rationale = note || (node.parent instanceof postcss.Rule ? comment(node.parent) : "");
        const decision = options.physical?.(file, parent, prop, rationale);
        if (decision !== "skip") {
          const isSize = size.test(prop);
          report(
            line,
            isSize ? "physical-size" : "physical-inset",
            decision?.severity ?? (isSize ? "review" : "violation"),
            decision?.message ??
              `Check ${prop} against the logical ${isSize ? "size" : "edge"} in both writing directions`,
            prop,
          );
        }
      }
      const raw = node.raws.value?.raw ?? node.value;
      const tokens = layoutValue(prop, raw, options.trackFill, line, report);
      const excerpt = prop + ": " + node.value;
      const layout = isLayoutProperty(prop);
      for (const token of tokens) {
        const value = dimension(token);
        if (!value) continue;
        if (!layout) continue;
        const spec = findLength(value, prop);
        if (spec && !note.includes(spec.token))
          report(
            // Two tracks can use the same length on different lines of a declaration.
            node.positionInside(node.prop.length + (node.raws.between ?? ":").length + token[2])
              .line,
            "layout-literal",
            spec.severity,
            prop + " uses " + value + " instead of var(" + spec.token + ")",
            excerpt,
          );
      }
      if (!options.spacing || !layout) return;
      for (const name of new Set(Array.from(variableReferences(raw), (ref) => ref.name))) {
        if (!name) continue;
        const role = options.spacing(parent, prop, name);
        if (role && !note.includes(role))
          report(
            line,
            "spacing-as-plane",
            "review",
            parent + " uses " + name + " for " + prop + ". Consider " + role,
            excerpt,
          );
      }
    });
    return candidate;
  };
}
