import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { releasePlan } from "../scripts/release-plan.mjs";

void test("only a stable version increase consuming all release notes can publish", () => {
  const notes = [".changeset/check-screen.md"];
  assert.equal(releasePlan("0.9.0", "0.9.0", [], []), "skip");
  assert.equal(releasePlan("0.9.0", "0.9.0", notes, []), "version");
  assert.equal(releasePlan("0.9.0", "0.10.0", [], notes), "publish");
  for (const version of ["0.8.0", "0.10.0-beta.1", "1", "1.2.03"]) {
    assert.throws(() => releasePlan("0.9.0", version, [], notes), /stable version/);
  }
  assert.throws(() => releasePlan("0.9.0", "0.9.1", notes, notes), /pending changesets/);
  assert.throws(() => releasePlan("0.9.0", "0.9.1", [], []), /pending changesets/);
});

void test("versioning follows the package across install and download pins while preserving history", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "verifier-version-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "docs"));
  copyFileSync(
    new URL("../scripts/version-docs.mjs", import.meta.url),
    join(cwd, "scripts/version-docs.mjs"),
  );
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ version: "1.2.3" }));
  const text = [
    "@mcp-b/ui-verifier@0.9.0",
    "vendor/ui-verifier-0.9.0/ui-verifier.tgz",
    "https://github.com/WebMCP-org/ui-verifier/releases/download/v0.9.0/ui-verifier-demo.zip",
    "https://github.com/WebMCP-org/ui-verifier/blob/v0.9.0/docs/evidence.md",
    "https://raw.githubusercontent.com/WebMCP-org/ui-verifier/v0.9.0/.github/media/example.png",
  ].join("\n");
  const history = "Requires 0.9.0 or later. Use playwright@1.61.1.";
  const guide = join(cwd, "docs/integration.md");
  writeFileSync(guide, text + "\n" + history);
  writeFileSync(join(cwd, "CHANGELOG.md"), text);
  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, ["scripts/version-docs.mjs"], { cwd });
    assert.equal(readFileSync(guide, "utf8"), text.replaceAll("0.9.0", "1.2.3") + "\n" + history);
    assert.equal(readFileSync(join(cwd, "CHANGELOG.md"), "utf8"), text);
  }
});
