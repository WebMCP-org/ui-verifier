import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("../", import.meta.url));
const fixtures = join(pkg, "tests/consumer");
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

function install(name, dependencies = {}) {
  const dir = join(temp, name);
  mkdirSync(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "example-" + name,
      type: "module",
      private: true,
      dependencies: {
        "@mcp-b/ui-verifier": "file:../" + readdirSync(temp).find((n) => n.endsWith(".tgz")),
        ...dependencies,
      },
    }),
  );
  const store = process.env.UI_VERIFIER_PNPM_STORE;
  run(dir, "pnpm", [
    "install",
    "--prefer-offline",
    "--ignore-scripts",
    ...(store ? ["--store-dir", store] : []),
  ]);
  return dir;
}

function verifyQuality(consumer) {
  // A skipped assertion exits zero, just like the fixed version.
  for (const [name, call, actual] of [
    ["stale", "test", 1],
    ["skipped", "test.skip", 1],
    ["fixed", "test", 0],
  ]) {
    writeFileSync(
      join(consumer, "cart.test.mjs"),
      `
      import { test, expect } from "vitest";
      ${call}("cart / reset", () => expect(${actual}).toBe(0));
      test("verifier / stale entry", () => expect(1).not.toBe(0));
    `,
    );
    run(
      consumer,
      "node_modules/.bin/vitest",
      [
        "run",
        "cart.test.mjs",
        "--reporter=@mcp-b/ui-verifier/vitest/reporter",
        "--outputFile=" + name + ".json",
      ],
      name === "stale" ? 1 : 0,
    );
  }
  run(consumer, "node", [
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { compareBaseline, requiredCases, summarize } from "@mcp-b/ui-verifier/vitest/results";
    const cases=requiredCases({surfaces:["cart"],environments:[{id:"reset"}],controls:["stale entry"]});
    function report(name,code) {
      const raw=JSON.parse(readFileSync(name+".json","utf8"));
      const result=summarize(raw,{code,timedOut:false,signal:null},cases);
      return {schemaVersion:1, verifier:{contract:"reset"}, environment:{node:process.version}, result};
    }
    const stale=report("stale",1), fixed=report("fixed",0), skipped=report("skipped",0);
    assert.equal(stale.result.status,"failed");
    assert.equal(fixed.result.status,"passed");
    assert.equal(skipped.result.status,"incomplete");
    assert.throws(()=>compareBaseline(stale,skipped,cases),/incomplete run/);
    assert.deepEqual(compareBaseline(stale,fixed,cases),{resolved:["cart / reset"],regressed:[]});
  `,
  ]);
  console.log(
    "Packed Vitest reporter distinguishes a product failure, a skipped check and its repair.",
  );
}

function fromTarball() {
  run(pkg, "pnpm", ["pack", "--pack-destination", temp]);
  const html = install("html");
  cpSync(join(fixtures, "policy.ts"), join(html, "policy.ts"));
  run(html, "node", [
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    import { resolvePolicy } from "@mcp-b/ui-verifier/policy";
    import { checkActionTrace } from "@mcp-b/ui-verifier/behavior/actions";
    import { proposeJsxComposition } from "@mcp-b/ui-verifier/composition/jsx";
    import preset from "./policy.ts";
    for (const peer of ["react","vite","storybook","vitest"])
    assert.throws(() => import.meta.resolve(peer),{code:"ERR_MODULE_NOT_FOUND"});
    const plan = { records: ["order"], steps: [{action:"submit",target:"order"}] };
    assert.equal(checkActionTrace("cart",plan,[{displayed:"order",effects:["order","order"]}]).outcome,"fail");
    const cart=proposeJsxComposition("function Cart(){ return <Form><Submit/></Form> }","Cart");
    assert.equal(cart.occurrences[1].owner,"Form");
    const policy=resolvePolicy(preset);
    assert.ok(policy.rules.RC01.locked);
    assert.equal(policy.rules.RC01.origins.definition, "ui-verifier@"+policy.engineVersion);
    assert.throws(()=>resolvePolicy({name:"app",version:"1",extends:[preset],rules:{RC01:"off"}}),/locked/);
  `,
  ]);
  writeFileSync(
    join(html, "consumer.ts"),
    `
    import { resolvePolicy, type Preset } from "@mcp-b/ui-verifier/policy";
    import { type Finding } from "@mcp-b/ui-verifier/report";
    import preset from "./policy.js";
    import { tokenNames, checkHtml } from "@mcp-b/ui-verifier/html";
    import { checkReferences } from "@mcp-b/ui-verifier/web";
    import { checkService } from "@mcp-b/ui-verifier/service";
    const app = { name: "orders", version: "1", extends: [preset] } satisfies Preset;
    resolvePolicy(app);
    const findings: Finding[] = checkHtml("", { subject: "app.html", contracts: [], tokens: tokenNames("") });
    findings.push(checkReferences(document));
    void checkService;
  `,
  );
  run(html, "node", [
    join(pkg, "node_modules/typescript/bin/tsc"),
    "--strict",
    "--noEmit",
    "--target",
    "es2023",
    "--module",
    "nodenext",
    "consumer.ts",
  ]);
  for (const file of ["checkout.html", "tokens.css", "custom-elements.json"])
    cpSync(join(fixtures, file), join(html, file));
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
        "./policy.ts",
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
  const consumer = install("orders", {
    "@storybook/addon-docs": "11.1.0",
    "@storybook/react-vite": "11.1.0",
    "@storybook/web-components-vite": "11.1.0",
    storybook: "11.1.0",
    vite: "8.4.5",
    vitest: "4.1.11",
    "@types/node": "26.6.4",
    "@types/react": "19.3.0",
    "@types/react-dom": "19.3.0",
    lit: "3.3.3",
    react: "19.3.0",
    "react-dom": "19.3.0",
    playwright: "1.61.1",
  });
  cpSync(fixtures, consumer, { recursive: true });
  verifyQuality(consumer);
  run(consumer, "node", [
    join(pkg, "node_modules/typescript/bin/tsc"),
    "--strict",
    "--skipLibCheck",
    "--noUncheckedSideEffectImports",
    "--noEmit",
    "--target",
    "es2024",
    "--module",
    "esnext",
    "--moduleResolution",
    "bundler",
    "public-api.ts",
  ]);
  const slots = {
    component: "Cart",
    id: "order-form",
    version: "1",
    parts: [
      { part: "form" },
      { part: "fieldset", owner: "form" },
      { part: "legend", owner: "fieldset" },
    ],
  };
  function compositionCheck(contract, code) {
    writeFileSync(join(consumer, "contract.json"), JSON.stringify(contract));
    const json = run(
      consumer,
      "node_modules/.bin/verify-ui",
      ["composition", "Cart.tsx", "--contract", "contract.json", "--json"],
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
  const reports = [];
  for (const renderer of ["native", "react"]) {
    env.RENDERER = renderer;
    // Exercise both registration paths. Factory previews no longer compose
    // the legacy annotations that the custom-element example uses.
    if (renderer === "react") {
      writeFileSync(
        join(consumer, ".storybook/preview.ts"),
        `
        import { definePreview } from "@storybook/react-vite";
        import addonDocs from "@storybook/addon-docs";
        import uiVerifier from "@mcp-b/ui-verifier/storybook/addon";
        export default definePreview({ addons: [addonDocs(), uiVerifier()] });
      `,
      );
    }
    const dir = "build-" + renderer;
    run(consumer, "node_modules/.bin/storybook", ["build", "--quiet", "-o", dir]);
    console.log(run(consumer, "node", ["check-health.mjs", dir]).trim());
    const result = JSON.parse(
      run(consumer, "node_modules/.bin/verify-ui", ["stories", dir, "--fingerprint", "--json"], 1),
    );
    assert.equal(result.coverage.findings[0].outcome, "pass");
    assert.equal(result.reports.length, 2);
    const [original, fixed] = result.reports;
    const check = (run, id, method = "browser") =>
      run.findings.find((f) => f.ruleId === id && f.method === method);
    assert.equal(check(fixed, "composition").outcome, "pass");
    if (renderer === "native") {
      const missing = check(original, "composition");
      assert.equal(missing.outcome, "fail");
      assert.deepEqual(missing.witness, {
        facts: {},
        part: "help",
        expected: ["counter.help"],
        observed: [],
      });
    } else {
      assert.equal(check(fixed, "composition", "formula").outcome, "pass");
    }
    const failed = check(original, "FC01");
    assert.equal(failed.outcome, "fail");
    assert.deepEqual(failed.steps, ["increment", "reset"]);
    assert.deepEqual(failed.witness.view, { quantity: 0, disabled: false, entries: ["1"] });
    assert.equal(check(original, "FC02").outcome, "fail");
    for (const rule of ["FC01", "FC02", "FC03", "WR02"])
      assert.equal(check(fixed, rule).outcome, "pass");
    assert.equal(fixed.exitCode, 0);
    assert.equal(fixed.policy.rules.FC01.origins.targets, "orders@1.0.0");
    assert.match(fixed.environment.treeDigest, /^[a-f0-9]{64}$/);
    assert.match(fixed.environment.viewportDigest, /^[a-f0-9]{64}$/);
    if (renderer === "native") assert.match(fixed.policy.rules.RC01.origins.locked, /checkout@/);
    else assert.equal(fixed.policy.rules.RC01.origins.locked, undefined);
    if (renderer === "native") {
      const missing = original.findings.find(
        (f) => f.ruleId === "registration" && f.subject === "order-note",
      );
      assert.equal(missing?.outcome, "fail");
      assert.deepEqual(missing.witness, { unregistered: 1 });
      assert.equal(check(fixed, "registration").outcome, "pass");
      const slot = original.findings.find(
        (f) => f.ruleId === "SH01" && f.scope === "configured shadow variant",
      );
      assert.equal(slot.outcome, "fail");
      assert.deepEqual(slot.witness.missing, ["help"]);
      assert.equal(check(original, "EV01").witness.composed, false);
      assert.equal(check(fixed, "EV01").outcome, "pass");
      assert.ok(
        fixed.findings.filter((f) => f.ruleId === "SH01").every((f) => f.outcome === "pass"),
      );
      assert.deepEqual(check(original, "FC01", "model").steps, failed.steps);
      assert.deepEqual(check(fixed, "FC01", "model").coverage, {
        states: 6,
        transitions: 30,
        representable: 18,
      });
    } else assert.equal(check(fixed, "FC01", "model"), undefined);
    assert.ok(check(fixed, "FC01").contract);
    reports.push(check(fixed, "FC01").contract);
    console.log(renderer, "original submitted 1 at zero, repaired browser trace passed.");
  }
  assert.deepEqual(reports[0], reports[1]);
  return consumer;
}

try {
  const consumer = fromTarball();
  assert.ok(existsSync(join(consumer, "node_modules/@mcp-b/ui-verifier/dist/cli.js")));
} finally {
  if (process.env.KEEP_UI_CONSUMER) console.log("Packed test directory", temp);
  else rmSync(temp, { recursive: true, force: true });
}
