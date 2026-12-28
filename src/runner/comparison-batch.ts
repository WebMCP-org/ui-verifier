import { errors, type Page } from "playwright";
import { runBrowserMatrix, type BrowserSuite, type MatrixOptions } from "./matrix.ts";
import type { Engine } from "./browser.ts";
import { waitForStory } from "./ready.ts";

export interface Capture {
  id: string;
  repeat: number;
  width: number;
  height: number;
  stage: "opening" | "final";
}

export type StoryReady = (
  page: Page,
  id: string,
  stage: "opening" | "final",
  timeout: number,
) => Promise<void>;

interface Batch extends Pick<
  MatrixOptions,
  "books" | "concurrency" | "context" | "launchOptions" | "log"
> {
  engine: Engine;
  ready?: StoryReady;
  jobs: Map<string, { capture: Capture; run: BrowserSuite }>;
  timeout: number;
  retryTimeout?: number;
}

/** Only an isolated timeout in the readiness hook is retryable. Page errors,
 * failed plays, incomplete shutdown and mixed builds remain inconclusive. */
export async function captureBatch({
  jobs,
  engine,
  ready,
  timeout,
  retryTimeout,
  ...matrix
}: Batch) {
  for (const ms of [timeout, retryTimeout ?? timeout])
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 120000)
      throw new Error("Use timeouts from 1 to 120000 ms.");
  async function attempt(selection: string[], wait: number) {
    const timedOut = new Set<string>();
    const pages = new WeakMap<Page, string>();
    const suites: Record<string, BrowserSuite> = {};
    for (const name of selection) {
      const job = jobs.get(name);
      if (!job) throw new Error("Missing capture job.");
      suites[name] = async (context) => {
        pages.set(context.page, name);
        await job.run(context);
      };
    }
    const { report } = await runBrowserMatrix({
      ...matrix,
      engines: [engine],
      suites,
      async ready(page, _, id) {
        const name = pages.get(page);
        const item = name && jobs.get(name);
        if (!item || !name) throw new Error("Unexpected capture page.");
        try {
          if (ready) await ready(page, id, item.capture.stage, wait);
          else await waitForStory(page, id, wait);
        } catch (error) {
          if (error instanceof errors.TimeoutError) timedOut.add(name);
          throw error;
        }
      },
    });
    const rows = Map.groupBy(report.results, (row) => row.suite);
    const failures = selection.flatMap((name) => {
      const checks = rows.get(name) ?? [];
      const [first] = checks;
      if (checks.length === 1 && first?.outcome === "pass") return [];
      const retryable = checks.length === 1 && first?.outcome === "error" && timedOut.has(name);
      return [{ name, retryable, reason: first?.reason ?? "Check the preview." }];
    });
    return {
      started: report.started,
      revisions: report.revisions,
      version: report.versions[engine],
      failures,
    };
  }

  function incomplete(failures: { name: string; reason: string }[]): never {
    throw new Error(
      "Incomplete comparison. " +
        failures
          .map(
            ({ name, reason }) =>
              (jobs.get(name)?.capture.id ?? engine) + " (" + name + "). " + reason,
          )
          .join("\n"),
    );
  }

  const first = await attempt([...jobs.keys()], timeout);
  const retries: Capture[] = [];
  if (first.failures.length) {
    if (!retryTimeout || !first.failures.every((item) => item.retryable))
      incomplete(first.failures);
    const names = first.failures.map((item) => item.name);
    for (const name of names) {
      const job = jobs.get(name);
      if (!job) throw new Error("Unknown capture retry.");
      retries.push(job.capture);
      matrix.log?.("Retrying " + job.capture.id + " (" + name + ")");
    }
    const next = await attempt(names, retryTimeout);
    if (next.failures.length) incomplete(next.failures);
    if (
      first.version !== next.version ||
      JSON.stringify(first.revisions) !== JSON.stringify(next.revisions)
    )
      throw new Error("Cannot combine captures from different builds or browser versions.");
  }
  if (!first.version) throw new Error("Missing browser version.");
  return { started: first.started, revisions: first.revisions, version: first.version, retries };
}
