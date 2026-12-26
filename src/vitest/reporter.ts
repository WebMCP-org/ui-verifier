import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { JsonReporter, type Reporter } from "vitest/node";

type RunEnd = Parameters<NonNullable<Reporter["onTestRunEnd"]>>;

/** Keep Vitest's assertion counts and attach the runner's independent completion signal. */
export default class QualityHarnessReporter extends JsonReporter {
  constructor(options: { outputFile?: string } = {}) {
    super({ ...options, filterMeta: () => false });
  }

  override async onTestRunEnd(modules: RunEnd[0], errors?: RunEnd[1], reason?: RunEnd[2]) {
    if (!errors || !reason) throw new Error("Vitest did not supply the run completion details.");
    const { root, outputFile } = this.ctx.config;
    const output =
      this.options.outputFile ?? (typeof outputFile === "string" ? outputFile : outputFile?.json);
    if (!output) throw new Error("The UI Verifier reporter requires --outputFile for this run.");

    // Vitest 5 writes the file in onTestRunEnd. A partial write or a report
    // missing execution details is rejected by summarize().
    await super.onTestRunEnd(modules);
    const path = resolve(root, output);
    const report = JSON.parse(await readFile(path, "utf8"));
    const execution = {
      reason,
      unhandledErrors: errors.map(({ name, message, stack }) => ({ name, message, stack })),
    };
    await writeFile(path, JSON.stringify({ ...report, execution }));
  }
}
