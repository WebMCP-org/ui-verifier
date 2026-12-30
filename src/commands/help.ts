const guidance = {
  stories: {
    summary: "Run the configured checks in a static Storybook.",
    input: "<storybook-static>",
    flags: [
      "--story <id> ... | --filter <pattern>  --initial  --fingerprint",
      "--width <px>  --height <px>  --theme dark|light",
      "--motion reduce|no-preference  --forced-colors",
      "--workers <count>  --timeout <ms>  --sandbox-assets <directory> ...",
    ],
  },
  focus: {
    summary: "Check where keyboard focus lands after activation and Escape.",
    input: "<storybook-static>",
    flags: [
      "--story <id> ... | --filter <text>  --book <id>  --played",
      "--sample | --sample-variants | --control <position>",
      "--selector <css>  --key Enter|Space  --no-escape",
      "--settle-ms <ms>  --fixed-time <ISO timestamp>",
      "--width <px>  --height <px>  --theme dark|light",
      "--workers <count>  --timeout <ms>  --sandbox-assets <directory> ...",
      "",
      "Use a trusted, disposable build. Each press can trigger a real action.",
      "Start with one story. Use --played to wait for its play function.",
      "For in-app navigation, run a separate scan with --selector 'a[href]'.",
    ],
  },
  compare: {
    summary: "Compare repeated observations at chosen viewport sizes.",
    input: "<storybook-static>",
    flags: [
      "--story <id> ... | --filter <text>  --book <name>  --out <file.json>",
      "--viewport 390x844 ...  --theme dark|light  --repeats <count>",
      "--timeout <ms>  --retry-timeout <ms>  --workers <count>",
      "--sandbox-assets <directory> ...  --prove",
    ],
  },
  html: {
    summary: "Check local markup against manifests, tokens and lint results.",
    input: "<file.html>",
    flags: [
      "--manifest <file.json> ...  --tokens <file.css> ...",
      "--oxlint <report.json>  --preset <name-or-file>",
    ],
  },
  composition: {
    summary: "Check component ownership or propose a composition contract.",
    input: "<component.tsx>",
    flags: ["--contract <slots.json> [--preset <name-or-file>]", "or --propose <component-name>"],
  },
  contract: {
    summary: "Check local service fixtures against a schema.",
    input: "<schema.json>",
    flags: ["--fixtures <data.json> [--preset <name-or-file>]"],
  },
  check: {
    summary: "Check React memo reuse in a local source file.",
    input: "<file.tsx>",
    flags: ["--inputs"],
  },
};

type Command = keyof typeof guidance;

export function isCommand(value: string | undefined): value is Command {
  return !!value && Object.hasOwn(guidance, value);
}

export function help(command?: Command) {
  const footer =
    "Add --json for machine-readable evidence.\nExit 0 success, 1 required failure, 2 required unknown, 3 error.";
  if (command) {
    const { input, summary, flags } = guidance[command];
    return [`verify-ui ${command} ${input} [options]`, summary, "", ...flags, "", footer].join(
      "\n",
    );
  }
  return [
    "verify-ui <command> <input> [options]",
    "",
    ...Object.entries(guidance).map(([name, guide]) => name.padEnd(14) + guide.summary),
    "",
    "Run verify-ui --version (or -v) to print the installed package version.",
    "Run verify-ui <command> --help for options and required inputs.",
    footer,
  ].join("\n");
}
