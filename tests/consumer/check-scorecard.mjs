import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { readEvidence } from "@mcp-b/ui-verifier/health/evidence";
import { runScorecard } from "@mcp-b/ui-verifier/runner/scorecard";
import { readFileSync, writeFileSync } from "node:fs";

export async function checkScorecard(page, directory, native, revision) {
  const folder = directory + "-review";
  const options = {
    folder,
    books: { shop: { directory, label: "Orders" } },
    scenarios: {
      phone: { width: 320, height: 740, theme: "light" },
      laptop: { width: 1280, height: 800, theme: "light" },
    },
    note: "</script><p>See the sample</p>",
  };
  const scored = await runScorecard(options);
  assert.equal(scored.exitCode, 1);
  const evidence = readEvidence(folder, {
    books: ["shop"],
    plan: { engines: {}, suites: {} },
    revision: revision,
  });
  assert.deepEqual(evidence.problems, []);
  assert.equal(evidence.samples.length, 2);
  assert.deepEqual(evidence.samples[0].summary.rules, scored.samples[0].summary.rules);
  const issues = evidence.samples.flatMap((s) => s.issues);
  assert.ok(issues.length > 0);
  assert.ok(issues.every((issue) => !("witness" in issue)));
  assert.deepEqual(
    scored.samples.map((s) => s.summary.failed),
    [1, 1],
  );
  assert.deepEqual(
    scored.samples.map((s) => s.revision),
    [revision, revision],
  );
  const rebuilt = await runScorecard({ ...options, read: true });
  assert.deepEqual(JSON.parse(JSON.stringify(scored)), JSON.parse(JSON.stringify(rebuilt)));
  await page.goto(pathToFileURL(folder + "/current-scorecard.html").href);
  assert.equal(await page.locator("#note").textContent(), options.note);
  assert.match(
    await page.locator("#overview").textContent(),
    /2 stories across 1 library · 4 browser runs/,
  );
  assert.match(await page.locator("#compact").innerText(), /Orders · 320 × 740 · light/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.locator("#sample").selectOption({ index: 1 });
  await page.getByRole("searchbox").fill("FC01");
  // The native fixture supplies a model and a browser witness for the same rule.
  const details = page.locator("#results details");
  const methods = native ? ["browser", "model"] : ["browser"];
  assert.equal(await details.count(), methods.length);
  for (const item of await details.all()) await item.locator("summary").click();
  const evidenceText = await page.locator("#results").innerText();
  for (const method of methods) assert.ok(evidenceText.includes("FC01 · " + method), method);
  assert.match(evidenceText, /--story order--original/);
  if (!native) {
    const scope = {
      ...options,
      scenarios: { phone: options.scenarios.phone },
      filter: "--repaired",
    };
    await assert.rejects(runScorecard(scope), /separate prefix/);
    const small = await runScorecard({ ...scope, prefix: "checkout" });
    assert.equal(small.samples[0].summary.stories, 1);
    assert.equal(small.exitCode, 0);
    const paths = {
      books: ["shop"],
      revision,
      plan: { engines: {}, suites: {} },
      focusedScorecard: "checkout-scorecard.json",
    };
    assert.equal(readEvidence(folder, paths).samples[0].summary.stories, 2);
    assert.equal(
      readEvidence(folder, { ...paths, scorecard: "missing.json" }).samples[0].summary.stories,
      1,
    );
    const old = {
      ...scored,
      samples: scored.samples.map((sample) => ({ ...sample, revision: "older" })),
    };
    writeFileSync(folder + "/old.json", JSON.stringify(old));
    assert.equal(
      readEvidence(folder, { ...paths, scorecard: "old.json" }).samples[0].summary.stories,
      1,
    );
    await assert.rejects(runScorecard({ ...options, prefix: "checkout", read: true }), /selection/);
    assert.deepEqual(
      JSON.parse(readFileSync(folder + "/current-scorecard.json", "utf8")),
      JSON.parse(JSON.stringify(scored)),
    );
  }
  const sampleFile = folder + "/" + scored.samples[0].name;
  const other = JSON.parse(readFileSync(sampleFile, "utf8"));
  writeFileSync(sampleFile, JSON.stringify({ ...other, captureId: "another-run" }));
  await assert.rejects(runScorecard({ ...options, read: true }), /single complete capture/);
  console.log(
    "Packed scorecard works offline, retains the broken sample and rejects mixed captures.",
  );
}
