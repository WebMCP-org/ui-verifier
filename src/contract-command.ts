import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { diagnostic, report } from "./report.ts";
import { choosePreset, normalize, policyInput, revision } from "./provenance.ts";
import { checkService } from "./service.ts";
import { checkJsxComposition } from "./jsx-composition.ts";

export async function contractCommand(
  command: "contract" | "composition",
  file: string,
  args: string[],
) {
  const jsx = command === "composition";
  const option = jsx ? "contract" : "fixtures";
  const { values } = parseArgs({
    args,
    options: {
      [option]: { type: "string" },
      preset: { type: "string" },
      json: { type: "boolean" },
    },
  });
  const companion = values[option];
  if (typeof companion !== "string" || !companion)
    throw new Error(
      jsx
        ? "Choose a composition with --contract <file.json>."
        : "Choose local fixture data with --fixtures <file.json>.",
    );
  const target = normalize(jsx ? file : companion);
  const definition = readFileSync(file, "utf8");
  const examples = readFileSync(companion, "utf8");
  const { policy, revision: policyRevision } = policyInput(
    await choosePreset(typeof values.preset === "string" ? values.preset : undefined),
  );
  const result = report(
    {
      storyId: target,
      inputRevision: revision(JSON.stringify([definition, examples])),
      runId: crypto.randomUUID(),
    },
    policy,
    policyRevision,
    jsx
      ? [checkJsxComposition(definition, target, JSON.parse(examples))]
      : checkService(JSON.parse(definition), JSON.parse(examples)),
    jsx
      ? { contract: normalize(companion), target: "explicit JSX slots" }
      : { schema: normalize(file), target: "local fixtures" },
  );
  if (values.json) console.log(JSON.stringify(result));
  else
    for (const row of result.findings) {
      console.error(diagnostic(row));
      if (row.witness?.candidate) console.error(JSON.stringify(row.witness.candidate));
      else if (jsx && row.witness) console.error(JSON.stringify(row.witness));
    }
  return result.exitCode;
}
