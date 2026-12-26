import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Reporter } from "vitest/node";
import type { StoryShard } from "../health/story-tests.ts";

export interface StoryReporterOptions {
  book: string;
  revision: string;
  outputFile: string;
}

/**
 * Add alongside Vitest's regular reporter on one Storybook project.
 * The addon supplies the CSF id on the executed test. Test titles, files,
 * error messages and other metadata never go into the health artifact.
 */
export function storybookReporter({ book, revision, outputFile }: StoryReporterOptions): Reporter {
  if (!book.trim() || !revision.trim() || !outputFile.trim())
    throw new Error("Story results require a book, source revision and output file.");
  let shard = { index: 1, count: 1 };
  return {
    onInit(context) {
      shard = context.config.shard ?? shard;
    },
    onTestRunEnd(modules, errors, reason) {
      const tests: StoryShard["tests"] = [];
      let unlinked = 0;
      let incomplete = reason === "interrupted" || errors.length > 0;
      for (const file of modules) {
        if (file.errors().length) incomplete = true;
        for (const suite of file.children.allSuites()) {
          if (suite.errors().length) incomplete = true;
        }
        for (const task of file.children.allTests()) {
          const meta = task.meta();
          const { state } = task.result();
          if (state === "pending") {
            incomplete = true;
            continue;
          }
          if (!("storyId" in meta) || typeof meta.storyId !== "string" || !meta.storyId.trim()) {
            unlinked++;
            continue;
          }
          const diagnostic = task.diagnostic();
          tests.push({
            id: meta.storyId,
            state,
            durationMs: Math.round(diagnostic?.duration ?? 0),
            retries: diagnostic?.retryCount ?? 0,
          });
        }
      }
      if (reason === "failed" && !tests.some((t) => t.state === "failed")) incomplete = true;
      const report: StoryShard = {
        schemaVersion: 1,
        book,
        revision,
        shard,
        incomplete,
        unlinked,
        tests,
      };
      mkdirSync(dirname(outputFile), { recursive: true });
      writeFileSync(outputFile, JSON.stringify(report) + "\n");
    },
  };
}
