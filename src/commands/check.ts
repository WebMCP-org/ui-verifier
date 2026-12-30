import { readFileSync } from "node:fs";
import { normalize } from "../policy/revision.ts";
import { checkMemo, inputError } from "../react/memo.ts";

export function checkCommand(file: string, flags: string[]) {
  const subject = normalize(file);
  const scope = flags.includes("--inputs") ? "destructured-inputs" : "direct-bindings";
  const usage = "Usage: verify-ui check <file.tsx> [--inputs] [--json]";

  function run() {
    if (
      new Set(flags).size !== flags.length ||
      flags.some((flag) => flag !== "--json" && flag !== "--inputs")
    )
      return inputError(subject, scope, usage);
    let source;
    try {
      source = readFileSync(file, "utf8");
    } catch (error) {
      return inputError(
        subject,
        scope,
        `Cannot read the input file (${typeof error === "object" && error && "code" in error && typeof error.code === "string" ? error.code : "unreadable"}).`,
      );
    }
    try {
      return checkMemo(source, subject, scope);
    } catch (error) {
      console.error(error);
      return inputError(subject, scope, "Unexpected verifier error.");
    }
  }

  const finding = run();
  if (flags.includes("--json")) console.log(JSON.stringify(finding));
  else
    console.error(
      `${subject} RC01 ${finding.outcome}: ${finding.summary}`,
      "reason" in finding ? finding.reason : finding.coverage,
    );
  return { pass: 0, fail: 1, unknown: 2, error: 3 }[finding.outcome];
}
