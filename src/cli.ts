#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { normalize } from "./policy/revision.ts";
import { checkMemo, inputError } from "./react/memo.ts";

const [command, file, ...flags] = process.argv.slice(2);
const subject = file ? normalize(file) : "";
const scope = flags.includes("--inputs") ? "destructured-inputs" : "direct-bindings";
const usage = "Usage: verify-ui check <file.tsx> [--inputs] [--json]";

function run() {
  if (
    command !== "check" ||
    !file ||
    file.startsWith("--") ||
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

function check() {
  const finding = run();
  if (process.argv.includes("--json")) console.log(JSON.stringify(finding));
  else
    console.error(
      `${subject} RC01 ${finding.outcome}: ${finding.summary}`,
      "reason" in finding ? finding.reason : finding.coverage,
    );
  process.exitCode = { pass: 0, fail: 1, unknown: 2, error: 3 }[finding.outcome];
}

try {
  if (command === "--help" || command === "-h" || command === "help") {
    console.log(
      [
        "verify-ui check <file.tsx> [--inputs]",
        "verify-ui stories <storybook-static> [--story <id> ...] [--filter <pattern>] [--width <px>] [--height <px>] [--theme dark|light] [--initial] [--motion reduce|no-preference] [--forced-colors] [--fingerprint] [--sandbox-assets <directory> ...] [--workers <count>] [--timeout <ms>]",
        "verify-ui compare <storybook-static> [--book <name>] [--out <file.json>] [--story <id> ... | --filter <text>] [--viewport 390x844 ...] [--theme dark|light] [--repeats <count>] [--timeout <ms>] [--retry-timeout <ms>] [--workers <count>] [--sandbox-assets <directory> ...] [--prove]",
        "verify-ui focus <storybook-static> [--book <id>] [--story <id> ... | --filter <text>] [--sample | --sample-variants | --control <position>] [--selector <css>] [--played] [--key Enter|Space] [--no-escape] [--settle-ms <ms>] [--fixed-time <ISO timestamp>] [--width <px>] [--height <px>] [--theme dark|light] [--workers <count>] [--timeout <ms>] [--sandbox-assets <directory> ...]",
        "verify-ui html <file.html> [--manifest <file.json> ...] [--tokens <file.css> ...] [--oxlint <report.json>] [--preset <name-or-file>]",
        "verify-ui composition <component.tsx> --contract <slots.json> [--preset <name-or-file>]",
        "verify-ui composition <component.tsx> --propose <component-name> [--json]",
        "verify-ui contract <schema.json> --fixtures <data.json> [--preset <name-or-file>]",
        "Append --json to emit machine-readable evidence. Exit 0 success, 1 required failure, 2 required unknown, 3 error.",
      ].join("\n"),
    );
  } else if (
    (command === "contract" || command === "composition") &&
    file &&
    !file.startsWith("--")
  ) {
    const { contractCommand } = await import("./commands/contract.ts");
    process.exitCode = await contractCommand(command, file, flags);
  } else if (command === "stories" && file && !file.startsWith("--")) {
    const { stories } = await import("./runner/stories.ts");
    process.exitCode = await stories(file, flags);
  } else if (command === "focus" && file && !file.startsWith("--")) {
    const { focusCommand } = await import("./commands/focus.ts");
    process.exitCode = await focusCommand(file, flags);
  } else if (command === "compare" && file && !file.startsWith("--")) {
    const { compareCommand } = await import("./commands/compare.ts");
    process.exitCode = await compareCommand(file, flags);
  } else if (command === "html" && file && !file.startsWith("--")) {
    const { htmlCommand } = await import("./commands/html.ts");
    process.exitCode = await htmlCommand(file, flags);
  } else check();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown error.";
  console.error(message);
  if (process.argv.includes("--json"))
    console.log(
      JSON.stringify({
        schemaVersion: 1,
        outcome: "error",
        summary: "Cannot run UI Verifier. See stderr.",
      }),
    );
  process.exitCode = 3;
}
