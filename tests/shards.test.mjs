import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runShard, selectShards } from "../src/storybook/shards.ts";

await test("takes the shard count from the workflow and runs one suite process without it", () => {
  assert.deepEqual(selectShards({}), { shardCount: 1, shards: [1] });
  assert.deepEqual(selectShards({ BROWSER_TEST_SHARD_COUNT: "4" }), {
    shardCount: 4,
    shards: [1, 2, 3, 4],
  });
  assert.deepEqual(selectShards({ BROWSER_TEST_SHARD: "2", BROWSER_TEST_SHARD_COUNT: "2" }), {
    shardCount: 2,
    shards: [2],
  });
  assert.throws(() => selectShards({ BROWSER_TEST_SHARD: "2" }), /exceeds/);
  assert.throws(
    () => selectShards({ BROWSER_TEST_SHARD: "5", BROWSER_TEST_SHARD_COUNT: "4" }),
    /exceeds/,
  );
  assert.throws(() => selectShards({ BROWSER_TEST_SHARD_COUNT: "0" }), /Invalid/);
  assert.throws(
    () => selectShards({ BROWSER_TEST_SHARD: "x", BROWSER_TEST_SHARD_COUNT: "2" }),
    /Invalid/,
  );
});

await test("terminates and retries a browser shard that exceeds its deadline", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "browser-test-runner-"));
  const marker = path.join(directory, "attempted");
  const source = `
    const fs = require("node:fs");
    const marker = process.argv[1];
    if (fs.existsSync(marker)) process.exit(0);
    fs.writeFileSync(marker, "1");
    setInterval(() => {}, 1_000);
  `;

  try {
    const result = await runShard({
      command: process.execPath,
      commandArgs: ["-e", source, marker],
      cwd: directory,
      shard: 1,
      shardCount: 1,
      timeoutMs: 1_000,
      log: () => {},
    });

    assert.equal(result.code, 0);
    assert.equal(result.attempts, 2);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

await test("a shard that exits 0 after its deadline is retried, not passed", async () => {
  // The tester-dies-after-acknowledging failure mode this script exists for:
  // a hung vitest that handles SIGTERM gracefully exits 0 having run only a
  // fraction of the suite. That must count as a timeout (retry), never a pass.
  const directory = await mkdtemp(path.join(os.tmpdir(), "browser-test-runner-"));
  const marker = path.join(directory, "attempted");
  const source = `
    const fs = require("node:fs");
    const marker = process.argv[1];
    if (fs.existsSync(marker)) process.exit(0);
    fs.writeFileSync(marker, "1");
    process.on("SIGTERM", () => process.exit(0));
    setInterval(() => {}, 1_000);
  `;

  try {
    const result = await runShard({
      command: process.execPath,
      commandArgs: ["-e", source, marker],
      cwd: directory,
      shard: 1,
      shardCount: 1,
      timeoutMs: 1_000,
      log: () => {},
    });

    assert.equal(result.attempts, 2);
    assert.equal(result.code, 0);
    assert.equal(result.timedOut, false);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

await test("does not retry an ordinary test failure", async () => {
  const result = await runShard({
    command: process.execPath,
    commandArgs: ["-e", "process.exit(7)"],
    cwd: process.cwd(),
    shard: 1,
    shardCount: 1,
    timeoutMs: 1_000,
    log: () => {},
  });

  assert.equal(result.code, 7);
  assert.equal(result.attempts, 1);
});
