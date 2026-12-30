import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { publint } from "publint";
import manifest from "../package.json" with { type: "json" };

// Derive the output set from tracked inputs. Listing dist/ would accept a stale
// module or a missing declaration as long as the packer made the same mistake.
function expectedFiles() {
  const files = ["LICENSE", "README.md", "package.json"];
  const tracked = execFileSync(
    "git",
    ["ls-files", "-z", "--", "src", "assets", "docs", "examples", "proofs", "skills"],
    {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
    },
  );
  for (const file of tracked.split("\0")) {
    if (/^src\/[\w/-]+\.tsx?$/.test(file)) {
      const base = file.replace(/^src\//, "dist/").replace(/\.tsx?$/, "");
      files.push(base + ".js", base + ".d.ts");
    } else if (
      /^proofs\/(?:(?:Verifier|Comparison|Diagnosis|Details)\.lean|lean-toolchain|setup-linux\.sh)$/.test(
        file,
      ) ||
      /^docs\/[\w-]+\.md$/.test(file) ||
      /^skills\/[a-z0-9-]+\/SKILL\.md$/.test(file) ||
      /^examples\/approval\.[\w-]+\.json$/.test(file) ||
      /^assets\/[\w-]+\.(?:css|css\.d\.ts|html)$/.test(file)
    ) {
      files.push(file);
    }
  }
  return new Set(files.map((file) => "package/" + file));
}

function checkDependencies(packed: Record<string, unknown>) {
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    const entries = packed[field];
    if (entries === undefined) continue;
    assert.ok(entries && typeof entries === "object" && !Array.isArray(entries), field);
    for (const [name, version] of Object.entries(entries)) {
      assert.ok(
        typeof version === "string" &&
          !/^(?:(?:workspace|catalog|file|link|portal):|(?:\.{0,2}|~|[a-z]:)[/\\])/i.test(version),
        field + "." + name + " needs a portable dependency specifier",
      );
    }
  }
}

export async function checkArchive(archive: string) {
  const list = (flags: string) =>
    execFileSync("tar", [flags, archive], { encoding: "utf8" }).split("\n").filter(Boolean);
  const expected = expectedFiles();
  const files = list("-tzf");
  for (const file of files) {
    assert.ok(expected.delete(file), "Unexpected or duplicate package entry " + file);
  }
  assert.equal(expected.size, 0, "Missing package files " + [...expected].join(", "));
  // A link has an ordinary name in the short listing. Check the file type too.
  for (const entry of list("-tvzf")) {
    assert.ok(entry.startsWith("-"), "Expected a regular file, found " + entry);
  }
  const bytes = readFileSync(archive);
  const { messages, pkg } = await publint({
    pack: { tarball: new Uint8Array(bytes).buffer },
    strict: true,
    level: "error",
  });
  assert.deepEqual(messages, []);
  checkDependencies(pkg);
  assert.ok(!pkg.private, "The release must be installable from the public registry");
  assert.equal(pkg.publishConfig?.access, "public");
  assert.equal(pkg.publishConfig?.registry, "https://registry.npmjs.org/");
  for (const field of ["name", "version", "license", "bin", "exports", "engines"] as const) {
    assert.deepEqual(pkg[field], manifest[field], "Packed " + field + " changed");
  }
  console.log(manifest.name + "@" + manifest.version + " verified " + files.length + " files.");
  return createHash("sha256").update(bytes).digest("hex");
}
