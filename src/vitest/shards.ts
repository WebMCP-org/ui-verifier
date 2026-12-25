import { spawn, type ChildProcess } from "node:child_process";
export const defaultTimeoutMs = 5 * 60 * 1000;
interface ProcessOptions {
  command: string;
  args: readonly string[];
  cwd: string;
  timeoutMs: number;
  log?: (message: string) => void;
}
interface Result {
  timedOut: boolean;
  code: number | null;
  signal: NodeJS.Signals | null;
}
export interface ShardOptions {
  command: string;
  commandArgs: readonly string[];
  cwd: string;
  timeoutMs?: number;
  maxAttempts?: number;
  shard: number;
  shardCount: number;
  log?: (message: string) => void;
}
function positiveInteger(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name];
  if (!value) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`Invalid ${name}: ${JSON.stringify(value)}`);
  }
  return number;
}

/**
 * The CI workflow owns the shard count: each job passes its matrix entry's
 * count, plus the one shard it runs. Without a count a suite is one process.
 */
export function selectShards(env: NodeJS.ProcessEnv) {
  const shardCount = positiveInteger(env, "BROWSER_TEST_SHARD_COUNT") ?? 1;
  const shard = positiveInteger(env, "BROWSER_TEST_SHARD");
  if (shard === undefined) {
    return { shardCount, shards: Array.from({ length: shardCount }, (_, index) => index + 1) };
  }
  if (shard > shardCount) {
    throw new Error(`BROWSER_TEST_SHARD ${shard} exceeds BROWSER_TEST_SHARD_COUNT ${shardCount}`);
  }
  return { shardCount, shards: [shard] };
}

function terminateProcessGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;

  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

export function runCommand({ command, args, cwd, timeoutMs, log = console.error }: ProcessOptions) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new Error("Expected a positive timeout.");
  return new Promise<Result>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      detached: process.platform !== "win32",
      env: { ...process.env, CI: "true" },
      stdio: "inherit",
    });

    let timedOut = false;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const timeout = setTimeout(() => {
      timedOut = true;
      log(`Browser test process exceeded ${Math.round(timeoutMs / 1000)} seconds; terminating it.`);
      terminateProcessGroup(child, "SIGTERM");
      forceKillTimer = setTimeout(() => terminateProcessGroup(child, "SIGKILL"), 5_000);
      forceKillTimer.unref();
    }, timeoutMs);
    timeout.unref();

    child.once("error", (error) => {
      clearTimeout(timeout);
      clearTimeout(forceKillTimer);
      reject(error);
    });

    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      clearTimeout(forceKillTimer);
      resolve({ code, signal, timedOut });
    });
  });
}

export async function runShard({
  command,
  cwd,
  shard,
  shardCount,
  timeoutMs = defaultTimeoutMs,
  maxAttempts = 2,
  commandArgs,
  log = console.error,
}: ShardOptions) {
  if (
    ![shard, shardCount, maxAttempts].every((n) => Number.isSafeInteger(n) && n >= 1) ||
    shard > shardCount
  )
    throw new Error("Invalid shard or attempt count.");
  const args = commandArgs;
  // Vitest cannot currently time out a tester that dies after acknowledging
  // execution, so bound the process and restart it: https://github.com/vitest-dev/vitest/issues/10791
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    log(`Running browser shard ${shard}/${shardCount} (attempt ${attempt}/${maxAttempts}).`);
    const result = await runCommand({ command, args, cwd, timeoutMs, log });

    // A timed-out shard is a failure even at exit code 0: a tester that
    // handles SIGTERM gracefully reports only the tests that ran before the
    // hang, and treating that as green means CI passes over an unexecuted
    // fraction of the suite.
    if (result.code === 0 && !result.timedOut) return { ...result, attempts: attempt };
    if (!result.timedOut || attempt === maxAttempts) return { ...result, attempts: attempt };
  }

  throw new Error("Browser test shard exhausted attempts without a result.");
}
