import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { dirname, resolve } from "node:path";
import postcss from "postcss";
import { checkHtml, tokenNames } from "../markup/html.ts";
import { importOxlint } from "../markup/oxlint.ts";
import { readManifests } from "../markup/manifest.ts";
import { expiryWarnings } from "../policy/exceptions.ts";
import { diagnostic, report } from "../policy/report.ts";
import { normalize, policyInput, revision, choosePreset } from "../policy/revision.ts";

export async function htmlCommand(path: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      manifest: { type: "string", multiple: true },
      tokens: { type: "string", multiple: true },
      oxlint: { type: "string" },
      preset: { type: "string" },
      json: { type: "boolean" },
    },
  });
  const { policy, revision: policyRevision } = policyInput(await choosePreset(values.preset));
  const sources = new Map<string, string>();
  const read = (file: string) => {
    const source = readFileSync(file, "utf8");
    sources.set(normalize(file), revision(source));
    return source;
  };
  const subject = normalize(path);
  const content = read(path);
  const contracts = readManifests((values.manifest ?? []).map(read));
  const seen = new Set<string>();
  const tokens = new Set<string>();
  // Only follow local imports in an explicitly supplied token sheet, never links in the HTML.
  function declarations(file: string) {
    const full = resolve(file);
    if (seen.has(full)) return;
    seen.add(full);
    const css = read(full);
    for (const name of tokenNames(css)) tokens.add(name);
    postcss.parse(css).walkAtRules("import", (rule) => {
      const match = /^["'](\.{1,2}\/[^"']+\.css)["']/.exec(rule.params);
      if (!match?.[1]) throw new Error("Token imports must reference local CSS.");
      declarations(resolve(dirname(full), match[1]));
    });
  }
  values.tokens?.forEach(declarations);
  if (seen.size && !tokens.size)
    throw new Error("No token declarations found in the supplied stylesheets.");
  const findings = checkHtml(content, { subject, contracts, tokens: [...tokens].sort() });
  if (values.oxlint) findings.push(...importOxlint(read(values.oxlint), normalize));
  const inputRevision = revision(
    JSON.stringify([...sources].sort(([a], [b]) => a.localeCompare(b))),
  );
  const run = report(
    { storyId: subject, inputRevision, runId: crypto.randomUUID() },
    policy,
    policyRevision,
    findings,
    {
      target: "static HTML",
      manifests: (values.manifest ?? []).map(normalize).join(", "),
      tokenSheets: seen.size,
      ...(values.oxlint && { oxlint: normalize(values.oxlint) }),
    },
  );
  if (values.json) console.log(JSON.stringify(run));
  else {
    for (const message of expiryWarnings(run.policy, run.storyId)) console.warn(message);
    for (const item of run.findings) console.error(diagnostic(item));
  }
  return run.exitCode;
}
