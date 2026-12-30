import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import manifest from "../package.json" with { type: "json" };

// Compare the merged version PR to its first parent. Ordinary pushes with no
// notes should do nothing, even when the registry is missing a version.
export function releasePlan(previous, version, pending, deleted) {
  if (previous === version) return pending.length ? "version" : "skip";

  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  const increasing = version.localeCompare(previous, "en", { numeric: true }) > 0;
  if (!stable.test(version) || !increasing || pending.length || !deleted.length) {
    throw new Error("Expected a stable version increase that consumed the pending changesets");
  }
  return "publish";
}

if (import.meta.main) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const previous = JSON.parse(git("show", "HEAD^1:package.json")).version;
  const notes = (file) => file && file !== ".changeset/README.md";
  const pending = globSync(".changeset/*.md").filter(notes);
  const deleted = git(
    "diff",
    "--diff-filter=D",
    "--name-only",
    "HEAD^1",
    "HEAD",
    "--",
    ".changeset/*.md",
  )
    .split("\n")
    .filter(notes);
  console.log(`action=${releasePlan(previous, manifest.version, pending, deleted)}`);
}
