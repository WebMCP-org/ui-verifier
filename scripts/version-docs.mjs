import { globSync, readFileSync, writeFileSync } from "node:fs";
import manifest from "../package.json" with { type: "json" };

const { version } = manifest;

// Only update pins to our distribution. Leave prerequisites, compatibility notes
// and links to project policies alone.
const pin =
  /(@mcp-b\/ui-verifier@|vendor\/ui-verifier-|WebMCP-org\/ui-verifier\/(?:blob\/|tree\/|releases\/(?:download|tag)\/)?v)\d+\.\d+\.\d+/g;
const preview =
  /(WebMCP-org\/ui-verifier\/(?:blob|tree)\/)main(?=\/docs\/(?:screens|rendering|browser)\.md)/g;

for (const path of globSync([
  "README.md",
  "DISTRIBUTION.md",
  "docs/**/*.md",
  "examples/README.md",
])) {
  const before = readFileSync(path, "utf8");
  const after = before.replace(pin, `$1${version}`).replace(preview, `$1v${version}`);
  if (before !== after) writeFileSync(path, after);
}
