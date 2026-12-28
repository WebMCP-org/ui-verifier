import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Publish an explicit incomplete record before launching a run. A crash or
 * failed proof must never leave a previous pass at the requested path. */
export function writeReport(
  path: string | undefined,
  data: unknown = { schemaVersion: 1, outcome: "unknown" },
) {
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true });
  const next = path + "." + process.pid + ".tmp";
  writeFileSync(next, JSON.stringify(data, null, 2) + "\n");
  renameSync(next, path);
}
