import { sheets } from "./styles.ts";
import type { Source } from "./source.ts";
import { prepareLayoutCss } from "./layout-css.ts";
import { auditLayoutScript } from "./layout-script.ts";

type Severity = "violation" | "review";
export const layoutRules = [
  "track-fill",
  "bare-1fr",
  "physical-inset",
  "physical-size",
  "container-physical",
  "local-breakpoint",
  "viewport-media",
  "viewport-100vw",
  "layout-literal",
  "spacing-as-plane",
  "fill-host-duplicate",
  "fill-host-candidate",
  "inline-layout",
  "js-layout-px",
  "break-compact-lockstep",
] as const;

export interface LayoutFinding {
  file: string;
  line: number;
  rule: (typeof layoutRules)[number];
  severity: Severity;
  message: string;
  excerpt: string;
}

export interface LayoutOptions {
  /** Describe the source scope to readers of the dashboard. */
  scope?: string;
  /** Restrict this inventory to runtime files and selected packages. */
  include?: (file: Source) => boolean;
  /** Name of the token for a shrinkable one-fraction grid track. */
  trackFill?: string;
  lengths?: readonly { token: string; lengths: readonly string[]; severity: Severity }[];
  /** Container conditions cannot refer to the CSS variable directly. */
  breakpoint?: { token: string; value: string; definitionPath?: string };
  /** Numeric widths and sizes that must name their corresponding CSS variable. */
  scriptSizes?: ReadonlyMap<number, string>;
  /** Return the preferred role for a spacing token in this selector, if any. */
  spacing?: (selector: string, property: string, token: string) => string | undefined;
  /** Receives the comment directly above the declaration or its owning rule. */
  physical?: (
    file: Source,
    selector: string,
    property: string,
    comment: string,
  ) => Severity | "skip" | undefined;
  /** Match an exact CSS class to a JSX owner. Return undefined outside this convention. */
  fillHost?: { attribute: string; recipe: string; className: (file: Source) => string | undefined };
}

export type ReportLayout = (
  line: number,
  rule: LayoutFinding["rule"],
  severity: Severity,
  message: string,
  excerpt: string,
) => void;

/** Inventory only the sources supplied by the host. No file discovery or naming
 * conventions are implied. CSS in static css templates uses original line numbers. */
export function layoutInventory(files: readonly Source[], options: LayoutOptions = {}) {
  const findings: LayoutFinding[] = [];
  const owners = new Set<string>();
  const candidates: { file: Source; line: number; name: string }[] = [];
  const reporter =
    (file: Pick<Source, "path">): ReportLayout =>
    (line, rule, severity, message, excerpt) => {
      findings.push({ file: file.path, line, rule, severity, message, excerpt: excerpt.trim() });
    };
  const auditCss = prepareLayoutCss(files, options, reporter);
  const selected = options.include ? files.filter(options.include) : files;
  for (const file of selected) {
    const report = reporter(file);
    const name = options.fillHost?.className(file);
    if (/\.[cm]?[jt]sx?$/.test(file.path) && auditLayoutScript(file, options, report) && name)
      owners.add(name);
    for (const { css, offset } of sheets(file)) {
      const line = auditCss(file, css, name, (n, ...rest) => report(n + offset, ...rest));
      if (name && line !== undefined) candidates.push({ file, line: line + offset, name });
    }
  }
  for (const { file, line, name } of candidates) {
    if (options.fillHost && !owners.has(name))
      reporter(file)(
        line,
        "fill-host-candidate",
        "review",
        "." + name + " fills both axes without a matching " + options.fillHost.recipe + " owner",
        "." + name,
      );
  }
  findings.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
  return { scope: options.scope, files: selected.length, findings };
}
