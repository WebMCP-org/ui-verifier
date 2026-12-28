import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { cart } from "./consumer/orders/composition.ts";
import { checkArchive } from "./distribution.ts";

const pkg = fileURLToPath(new URL("../", import.meta.url));
const checks = join(pkg, "tests/consumer");
const orders = join(checks, "orders");
const artifacts = join(pkg, "artifacts");
const temp = mkdtempSync(join(tmpdir(), "packed-verifier-"));
const env = { ...process.env, STORYBOOK_DISABLE_TELEMETRY: "1" };

function run(cwd, exe, args, expected = 0) {
  const result = spawnSync(exe, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== expected) {
    console.error(result.stdout.slice(-2200), result.stderr.slice(-2600));
    throw new Error(exe + " exited " + result.status + ", expected " + expected);
  }
  return result.stdout;
}

function install(dir) {
  const store = process.env.UI_VERIFIER_PNPM_STORE;
  run(dir, "pnpm", [
    "install",
    "--prefer-offline",
    "--ignore-scripts",
    ...(store ? ["--store-dir", store] : []),
  ]);
}

function prepareArchive(input) {
  const archive = join(temp, "ui-verifier.tgz");
  if (input) cpSync(input, archive, { dereference: true });
  else run(pkg, "pnpm", ["pack", "--out", archive]);
  return archive;
}

function copyCheck(dir, file) {
  cpSync(join(checks, file), join(dir, file));
}

function verifyQuality(consumer) {
  // A skipped assertion exits zero, just like the fixed version.
  for (const [name, call, actual] of [
    ["stale", "test", 1],
    ["skipped", "test.skip", 1],
    ["unhandled", "test", 0],
    ["fixed", "test", 0],
  ]) {
    writeFileSync(
      join(consumer, "cart.test.mjs"),
      `
      import { test, expect } from "vitest";
      ${call}("cart / reset", { retry: 1 }, ({ task }) => {
        task.meta.storyId = "cart--reset";
        task.meta.internal = "do not export";
        expect(${actual}).toBe(0);
      });
      test("verifier / stale entry", async () => {
        expect(1).not.toBe(0);
        if (${name === "unhandled"}) {
          // Both checks pass, but the runtime reports an error outside either assertion.
          void Promise.reject(new Error("late cart rejection"));
          await new Promise(resolve => setImmediate(resolve));
        }
      });
    `,
    );
    writeFileSync(
      join(consumer, "vitest.config.mjs"),
      `
      import QualityReporter from "@mcp-b/ui-verifier/vitest/reporter";
      import { storybookReporter } from "@mcp-b/ui-verifier/vitest/storybook";
      export default { test: { reporters: [
        new QualityReporter(),
        storybookReporter({book:"shop",revision:"current",outputFile:"reports/${name}.json"}),
      ] } };
    `,
    );
    run(
      consumer,
      "node_modules/.bin/vitest",
      ["run", "cart.test.mjs", "--shard=1/1", "--outputFile=" + name + ".json"],
      name === "stale" || name === "unhandled" ? 1 : 0,
    );
  }

  copyCheck(consumer, "check-vitest.mjs");
  run(consumer, "node", ["check-vitest.mjs"]);
  console.log(
    "Packed Vitest reporter distinguishes a product failure, a skip, an unhandled rejection and a repair.",
  );
}

function verifyHtml() {
  const html = join(temp, "html");
  mkdirSync(html);
  writeFileSync(
    join(html, "package.json"),
    JSON.stringify({
      name: "example-html",
      type: "module",
      private: true,
      dependencies: { "@mcp-b/ui-verifier": "file:../ui-verifier.tgz" },
    }),
  );
  install(html);
  cpSync(join(orders, "policy.ts"), join(html, "orders/policy.ts"));
  copyCheck(html, "check-html.mjs");
  copyCheck(html, "html-api.ts");
  const versions = process.env.UI_VERIFIER_TEST_NODE?.split(" ") ?? [];
  if (!versions.length) run(html, "node", ["check-html.mjs"]);
  for (const version of versions) {
    // Reuse this peer-free install. Browser builds run only on the repository pin.
    run(html, "vp", ["env", "exec", "--node", version, "node", "check-html.mjs", version]);
    console.log("Checked the installed API without UI peers on Node " + version + ".");
  }
  run(html, "node", [
    join(pkg, "node_modules/typescript/bin/tsc"),
    "--strict",
    "--noEmit",
    "--target",
    "es2023",
    "--module",
    "nodenext",
    "html-api.ts",
  ]);
  for (const file of ["checkout.html", "tokens.css", "custom-elements.json"])
    cpSync(join(orders, file), join(html, file));
  const markup = JSON.parse(
    run(
      html,
      "node_modules/.bin/verify-ui",
      [
        "html",
        "checkout.html",
        "--manifest",
        "custom-elements.json",
        "--tokens",
        "tokens.css",
        "--preset",
        "./orders/policy.ts",
        "--json",
      ],
      1,
    ),
  );
  assert.equal(
    markup.findings.find((f) => f.ruleId === "CS01").witness.correction,
    "--orders-text",
  );
  assert.equal(markup.findings.find((f) => f.ruleId === "HTML01").witness.correction, "help");
  console.log("Packed HTML and policy checks run without React, Vite, Storybook or Vitest.");
}

function verifyComposition(consumer) {
  const slots = cart.contract;
  function compositionCheck(contract, code) {
    writeFileSync(join(consumer, "contract.json"), JSON.stringify(contract));
    const json = run(
      consumer,
      "node_modules/.bin/verify-ui",
      ["composition", cart.file, "--contract", "contract.json", "--json"],
      code,
    );
    return JSON.parse(json).findings[0];
  }
  assert.equal(compositionCheck(slots, 0).outcome, "pass");
  assert.deepEqual(
    compositionCheck({ ...slots, parts: [...slots.parts, { part: "footer", owner: "form" }] }, 1)
      .witness.expected,
    ["form.children"],
  );
  assert.equal(compositionCheck({ ...slots, component: "Unknown" }, 2).outcome, "unknown");
}

// Copy the tracked example, including both hidden Storybook config folders,
// without developer files, build outputs, or the consumer test harness.
function copyExample(dir) {
  mkdirSync(dir, { recursive: true });
  const files = run(orders, "git", ["ls-files", "-z", "--", "."]).split("\0").filter(Boolean);
  for (const file of files) {
    // Uploading the Storybook configs requires include-hidden-files on the preview.
    assert.match(
      file,
      /^(?:\.storybook(?:-native)?\/)?[\w-]+(?:\.stories)?\.(?:tsx?|mjs|css|html|json|mdx)$/,
    );
    assert.ok(lstatSync(join(orders, file)).isFile(), file);
    cpSync(join(orders, file), join(dir, file));
  }
  cpSync(join(checks, "orders.package.json"), join(dir, "package.json"));
}

// Compile and replay the exact snippets a user gets from the installed guide.
// Reuse the Orders dependencies, but keep the guide's config and stories isolated.
function copyGuide(consumer) {
  const guide = readFileSync(
    join(consumer, "node_modules/@mcp-b/ui-verifier/docs/integration.md"),
    "utf8",
  );
  const files = [".storybook/main.ts", ".storybook/preview.ts", "src/Approval.stories.tsx"];
  for (const dir of [".storybook", "src"])
    mkdirSync(join(consumer, "guide", dir), { recursive: true });
  return files.map((file) => {
    const block = guide.split("```").find((item) => item.split("\n", 2)[1] === "// " + file);
    assert.ok(block, "Missing integration example for " + file);
    const path = join("guide", file);
    writeFileSync(join(consumer, path), block.slice(block.indexOf("\n") + 1));
    return path;
  });
}

function verifyGuide(consumer) {
  run(consumer, "node_modules/.bin/storybook", [
    "build",
    "--quiet",
    "-c",
    "guide/.storybook",
    "-o",
    "build-guide",
  ]);
  for (const [storyId, code, observed] of [
    ["billing-approval--stale", 1, "1042"],
    ["billing-approval--review", 0, "1043"],
  ]) {
    const output = run(
      consumer,
      "node_modules/.bin/verify-ui",
      ["stories", "build-guide", "--story", storyId, "--json"],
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

function verifyOrders() {
  const consumer = join(temp, "orders");
  copyExample(consumer);
  install(consumer);
  copyCheck(consumer, "public-api.ts");
  for (const name of [
    "calibration",
    "comparison",
    "form-owners",
    "health",
    "matrix",
    "panel",
    "runtime",
    "saved",
    "scorecard",
    "shadow",
  ])
    copyCheck(consumer, "check-" + name + ".mjs");
  verifyQuality(consumer);
  run(consumer, "node", [
    join(pkg, "node_modules/typescript/bin/tsc"),
    "--strict",
    "--noUncheckedIndexedAccess",
    "--skipLibCheck",
    "--noUncheckedSideEffectImports",
    "--noEmit",
    "--target",
    "es2024",
    "--module",
    "esnext",
    "--moduleResolution",
    "bundler",
    "--jsx",
    "react-jsx",
    "public-api.ts",
    ...copyGuide(consumer),
  ]);

  verifyGuide(consumer);
  verifyComposition(consumer);
  if (process.env.UI_VERIFIER_TEST_FIREFOX === "1") {
    copyCheck(consumer, "check-firefox.mjs");
    console.log(run(consumer, "node", ["check-firefox.mjs"]).trim());
  }
  if (process.env.UI_VERIFIER_TEST_LEAN === "1") {
    copyCheck(consumer, "check-lean.mjs");
    copyCheck(consumer, "ActionHistory.lean");
    copyCheck(consumer, "check-action-history.mjs");
    console.log(run(consumer, "node", ["prove.mjs"]).trim());
    console.log(run(consumer, "node", ["check-lean.mjs"]).trim());
    console.log(run(consumer, "node", ["check-action-history.mjs"]).trim());
  }
  const contracts = ["native", "react"].map((renderer) => {
    run(consumer, "pnpm", ["run", "build:" + renderer]);
    if (renderer === "react") {
      const proof = process.env.UI_VERIFIER_TEST_LEAN === "1" ? ["--prove"] : [];
      for (const script of ["study.ts", "submission.mjs"]) {
        console.log(run(consumer, "node", [script, ...proof]).trim());
      }
    }
    const dir = "build-" + renderer;
    console.log(run(consumer, "node", ["check-health.mjs", dir, renderer]).trim());
    const contract = JSON.parse(run(consumer, "node", ["check.mjs", renderer, "--json"]));
    console.log(renderer, "original submitted 1 at zero, repaired browser trace passed.");
    return contract;
  });
  assert.deepEqual(contracts[0], contracts[1]);
  return consumer;
}

function savePreview(consumer, archive, digest) {
  const dir = join(artifacts, "orders");
  copyExample(dir);
  if (process.env.UI_VERIFIER_TEST_LEAN === "1")
    cpSync(join(consumer, "proofs"), join(artifacts, "proofs"), { recursive: true });
  cpSync(join(consumer, "pnpm-lock.yaml"), join(dir, "pnpm-lock.yaml"));
  cpSync(archive, join(artifacts, "ui-verifier.tgz"));
  writeFileSync(join(artifacts, "ui-verifier.tgz.sha256"), digest + "  ui-verifier.tgz\n");
  cpSync(join(pkg, "examples/README.md"), join(artifacts, "README.md"));
  cpSync(join(pkg, "LICENSE"), join(artifacts, "LICENSE"));
  console.log("Saved the checked package, Orders example and lockfile in artifacts/.");
}

try {
  const archive = prepareArchive(process.argv[2]);
  rmSync(artifacts, { recursive: true, force: true });
  const digest = await checkArchive(archive);
  verifyHtml();
  const consumer = verifyOrders();
  savePreview(consumer, archive, digest);
} finally {
  if (process.env.KEEP_UI_CONSUMER) console.log("Packed test directory", temp);
  else rmSync(temp, { recursive: true, force: true });
}
