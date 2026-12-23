import { JsonReporter, type Reporter } from "vitest/node";

type RunEnd = Parameters<NonNullable<Reporter["onTestRunEnd"]>>;

/** Vitest 4's JSON reporter omits unhandled errors and the run-end reason. */
export default class QualityHarnessReporter extends JsonReporter {
  private execution?: {
    reason: RunEnd[2];
    unhandledErrors: { name?: string; message?: string; stack?: string }[];
  };
  constructor(options: ConstructorParameters<typeof JsonReporter>[0] = {}) {
    super(options);
  }

  override async onTestRunEnd(modules: RunEnd[0], errors?: RunEnd[1], reason?: RunEnd[2]) {
    if (!errors || !reason) throw new Error("Vitest did not supply the run completion details.");
    this.execution = {
      reason,
      unhandledErrors: errors.map(({ name, message, stack }) => ({ name, message, stack })),
    };
    await super.onTestRunEnd(modules);
  }

  override async writeReport(json: string) {
    await super.writeReport(JSON.stringify({ ...JSON.parse(json), execution: this.execution }));
  }
}
