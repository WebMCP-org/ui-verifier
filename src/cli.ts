#!/usr/bin/env node
import manifest from "../package.json" with { type: "json" };
import { help, isCommand } from "./commands/help.ts";

function helpFlag(value: string | undefined) {
  return value === "--help" || value === "-h";
}

async function run([command, file, ...flags]: string[]) {
  if (command === "--version" || command === "-v") {
    console.log(manifest.version);
    return 0;
  }
  if (helpFlag(command) || (command === "help" && (!file || helpFlag(file)))) {
    console.log(help());
    return 0;
  }
  const name = command === "help" ? file : command;
  if (!isCommand(name))
    throw new Error(`${name ? "Unknown command." : "Missing command."}\n\n${help()}`);
  if (command === "help" || helpFlag(file) || flags.some(helpFlag)) {
    console.log(help(name));
    return 0;
  }
  if (!file || file.startsWith("--")) throw new Error(`Missing input.\n\n${help(name)}`);

  switch (name) {
    case "composition":
    case "contract":
      return (await import("./commands/contract.ts")).contractCommand(name, file, flags);
    case "stories":
      return (await import("./runner/stories.ts")).stories(file, flags);
    case "focus":
      return (await import("./commands/focus.ts")).focusCommand(file, flags);
    case "compare":
      return (await import("./commands/compare.ts")).compareCommand(file, flags);
    case "html":
      return (await import("./commands/html.ts")).htmlCommand(file, flags);
    case "check":
      return (await import("./commands/check.ts")).checkCommand(file, flags);
  }
}

try {
  process.exitCode = await run(process.argv.slice(2));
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
