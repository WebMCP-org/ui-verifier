import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const renderer = process.argv[2];
assert.ok(["react", "native"].includes(renderer));
const dir = "build-" + renderer;
const cli = fileURLToPath(import.meta.resolve("@mcp-b/ui-verifier/cli"));
const run = spawnSync(process.execPath, [cli, "stories", dir, "--fingerprint", "--json"], {
  encoding: "utf8",
  timeout: 180000,
  maxBuffer: 8 * 1024 ** 2,
});
if (run.error) throw run.error;
// A passing example requires the verifier to reject the broken story.
if (run.status !== 1) {
  console.error(run.stderr, run.stdout.slice(-1200));
  throw new Error("Expected a known failure in Original. Received exit code " + run.status);
}
const result = JSON.parse(run.stdout);
assert.equal(result.coverage.findings[0].outcome, "pass");
assert.equal(result.reports.length, 2);
const original = result.reports.find((report) => report.storyId === "order--original");
const fixed = result.reports.find((report) => report.storyId === "order--repaired");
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
  assert.ok(fixed.findings.filter((f) => f.ruleId === "SH01").every((f) => f.outcome === "pass"));
  assert.deepEqual(check(original, "FC01", "model").steps, failed.steps);
  assert.deepEqual(check(fixed, "FC01", "model").coverage, {
    states: 6,
    transitions: 30,
    representable: 18,
  });
} else assert.equal(check(fixed, "FC01", "model"), undefined);
assert.ok(check(fixed, "FC01").contract);

assert.ok(JSON.parse(readFileSync(dir + "/health.json", "utf8")).revision);
if (process.argv.includes("--json")) console.log(JSON.stringify(check(fixed, "FC01").contract));
else
  console.log(
    renderer +
      " | Reproduced a stale submission after increment and reset. Repair and composition passed. Health data generated.",
  );
