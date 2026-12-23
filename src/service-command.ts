import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { diagnostic, report } from "./report.ts";
import { choosePreset, normalize, policyInput, revision } from "./provenance.ts";
import { checkService } from "./service.ts";

export async function serviceCommand(schema: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      fixtures: { type: "string" },
      preset: { type: "string" },
      json: { type: "boolean" },
    },
  });
  if (!values.fixtures) throw new Error("Choose local fixture data with --fixtures <file.json>.");
  const definition = readFileSync(schema, "utf8");
  const examples = readFileSync(values.fixtures, "utf8");
  const { policy, revision: policyRevision } = policyInput(await choosePreset(values.preset));
  const result = report(
    {
      storyId: normalize(values.fixtures),
      inputRevision: revision(JSON.stringify([definition, examples])),
      runId: crypto.randomUUID(),
    },
    policy,
    policyRevision,
    checkService(JSON.parse(definition), JSON.parse(examples)),
    { schema: normalize(schema), target: "local fixtures" },
  );
  if (values.json) console.log(JSON.stringify(result));
  else
    for (const row of result.findings) {
      console.error(diagnostic(row));
      if (row.witness?.candidate) console.error(JSON.stringify(row.witness.candidate));
    }
  return result.exitCode;
}
