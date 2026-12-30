import { readFileSync } from "node:fs";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { expiryWarnings } from "../policy/exceptions.ts";
import { diagnostic, report } from "../policy/report.ts";
import { choosePreset, normalize, policyInput, revision } from "../policy/revision.ts";
import { checkService } from "../behavior/service.ts";
import { checkJsxComposition, proposeJsxComposition } from "../composition/jsx.ts";

export async function contractCommand(
  command: "contract" | "composition",
  file: string,
  args: string[],
) {
  const jsx = command === "composition";
  const option = jsx ? "contract" : "fixtures";
  const options: ParseArgsOptionsConfig = {
    [option]: { type: "string" },
    preset: { type: "string" },
    json: { type: "boolean" },
  };
  if (jsx) options.propose = { type: "string" };
  const { values } = parseArgs({ args, options });
  const companion = values[option];
  if (jsx && typeof values.propose === "string") {
    if (companion || values.preset || !values.propose.trim())
      throw new Error("Use --propose <component> separately from a policy or contract.");
    const proposal = proposeJsxComposition(readFileSync(file, "utf8"), values.propose);
    console.log(JSON.stringify(proposal, null, values.json ? 0 : 2));
    return proposal.kind === "proposal" ? 0 : 2;
  }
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
  else {
    for (const message of expiryWarnings(result.policy, result.storyId)) console.warn(message);
    for (const row of result.findings) {
      console.error(diagnostic(row));
      if (row.witness?.candidate) console.error(JSON.stringify(row.witness.candidate));
      else if (jsx && row.witness) console.error(JSON.stringify(row.witness));
    }
  }
  return result.exitCode;
}
