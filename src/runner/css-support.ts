import { sourceLine } from "../markup/css.ts";
import type { Page } from "playwright";
import postcss from "postcss";
import type { Source } from "../health/source.ts";
import { sheets } from "../health/styles.ts";

export interface RejectedDeclaration {
  path: string;
  line: number;
  selector: string;
  property: string;
  value: string;
  /** A declaration for this property in the same block parsed successfully. */
  alternative: boolean;
}

/** Ask one browser which literal declarations it accepts. This probes parser
 * support only. Cascade, media conditions and var() substitution need a render. */
export async function checkStyleSupport(page: Page, sources: readonly Source[]) {
  const declarations: {
    path: string;
    line: number;
    selector: string;
    property: string;
    value: string;
    rule: postcss.Rule;
  }[] = [];
  for (const source of sources) {
    for (const { css, offset } of sheets(source)) {
      postcss.parse(css, { from: source.path }).walkDecls((d) => {
        if (d.prop.startsWith("--") || d.parent?.type !== "rule") return;
        declarations.push({
          path: source.path,
          line: offset + sourceLine(d),
          selector: d.parent.selector,
          property: d.prop,
          value: d.raws.value?.raw ?? d.value,
          rule: d.parent,
        });
      });
    }
  }
  // Send one batch of strings to the page. Keep file paths and selectors local.
  const indices = await page.evaluate(
    (pairs: [string, string][]) => {
      const rejected: number[] = [];
      pairs.forEach(([name, value], i) => {
        if (!CSS.supports(name, value)) rejected.push(i);
      });
      return rejected;
    },
    declarations.map(({ property, value }): [string, string] => [property, value]),
  );
  const rejectedIndices = new Set(indices);
  const accepted = new Map<postcss.Rule, Set<string>>();
  declarations.forEach(({ rule, property }, index) => {
    if (rejectedIndices.has(index)) return;
    const properties = accepted.get(rule) ?? new Set<string>();
    properties.add(property.toLowerCase());
    accepted.set(rule, properties);
  });
  const rejected = indices.map((i): RejectedDeclaration => {
    const declaration = declarations[i];
    if (!declaration) throw new Error("Received an unknown CSS declaration index.");
    const { rule, ...row } = declaration;
    return { ...row, alternative: accepted.get(rule)?.has(row.property.toLowerCase()) ?? false };
  });
  return { checked: declarations.length, rejected };
}
