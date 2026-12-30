import { readFileSync } from "node:fs";
import manifest from "../package.json" with { type: "json" };

const { version } = manifest;

const pr = process.argv.includes("--pr");
const repo = "https://github.com/WebMCP-org/ui-verifier";
const ref = pr ? "changeset-release/main" : `v${version}`;
const entry = readFileSync("CHANGELOG.md", "utf8").split(/^## /m)[1];
if (!entry?.startsWith(`${version}\n`)) throw new Error(`Missing changelog for ${version}`);
const changes = entry
  .slice(version.length)
  .trim()
  .replaceAll("](docs/", `](${repo}/blob/${ref}/docs/`)
  .replaceAll("](skills/)", `](${repo}/tree/${ref}/skills/)`);

if (pr) {
  console.log(`## Release @mcp-b/ui-verifier ${version}

Review the changes and install instructions below. Merging this PR starts [Verify](${repo}/actions/workflows/ci.yml) on main. After it passes, [Release](${repo}/blob/main/.github/workflows/release.yml) publishes that tested tarball to [npm](https://www.npmjs.com/package/@mcp-b/ui-verifier) and attaches the package, demo and checksums to GitHub.

[Changesets](https://github.com/changesets/action) refreshes this PR as changes land. See the [release guide](${repo}/blob/main/DISTRIBUTION.md#publish-to-npm-and-github) before merging.
`);
}
console.log(changes);
console.log(`
[Install guide](${repo}/blob/${ref}/docs/integration.md) · [Orders demo](${repo}/tree/${ref}/examples)`);
