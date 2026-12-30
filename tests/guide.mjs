import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import demo from "./consumer/orders.package.json" with { type: "json" };
import manifest from "../package.json" with { type: "json" };

// The demo already has a lockfile by the time we verify the guide. Start with a
// minimal host so a missing dependency or install-script prompt fails the check.
export function installGuide({ dir, guide, archive, run }) {
  const host = [
    "@storybook/react-vite",
    "@types/node",
    "@types/react",
    "@types/react-dom",
    "react",
    "react-dom",
    "storybook",
    "typescript",
    "vite",
  ];
  const pkg = {
    name: "invoice-example",
    private: true,
    type: "module",
    packageManager: demo.packageManager,
    devDependencies: Object.fromEntries(host.map((name) => [name, demo.devDependencies[name]])),
  };
  const release = `${manifest.name}@${manifest.version}`;
  const tarball = "./ui-verifier.tgz";
  cpSync(archive, join(dir, tarball));
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));

  // Run just the two known pnpm commands, without evaluating Markdown as shell code.
  const install = guide.split("\n").filter((line) => /^pnpm (?:add|install) /.test(line));
  const commands = [
    `pnpm add -D ${release} playwright@${demo.devDependencies.playwright} --ignore-scripts`,
    "pnpm install --frozen-lockfile --ignore-scripts",
  ];
  assert.deepEqual(install, commands);
  const store = process.env.UI_VERIFIER_PNPM_STORE;
  // CI runs before publication. Exercise this build, even if npm has an older release.
  for (const line of install) {
    const args = line.split(" ").slice(1);
    run(dir, "pnpm", [
      ...args.map((arg) => (arg === release ? tarball : arg)),
      "--prefer-offline",
      ...(store ? ["--store-dir", store] : []),
    ]);
  }

  for (const folder of [".storybook", "src"]) mkdirSync(join(dir, folder));
  const files = [".storybook/main.ts", ".storybook/preview.ts", "src/Approval.stories.tsx"];
  for (const file of files) {
    const block = guide.split("```").find((item) => item.split("\n", 2)[1] === "// " + file);
    assert.ok(block, "Missing integration example for " + file);
    writeFileSync(join(dir, file), block.slice(block.indexOf("\n") + 1));
  }
  return files.map((file) => join(dir, file));
}

export function verifyGuide(dir, run) {
  run(dir, "node_modules/.bin/storybook", ["build", "--quiet", "-o", "storybook-static"]);
  for (const [storyId, code, observed] of [
    ["billing-approval--stale", 1, "1042"],
    ["billing-approval--review", 0, "1043"],
  ]) {
    const output = run(
      dir,
      "node_modules/.bin/verify-ui",
      ["stories", "storybook-static", "--story", storyId, "--json"],
      code,
    );
    const [report] = JSON.parse(output).reports;
    assert.equal(report.storyId, storyId);
    const action = report.findings.find((finding) => finding.ruleId === "ST08");
    assert.equal(action.outcome, code ? "fail" : "pass");
    assert.equal(action.expected, "1043");
    assert.equal(action.observed, observed);
  }
  console.log("The installed guide catches the wrong approval and accepts the selected invoice.");
}
