/** Put the longest suites first on the least loaded worker. Use the same
 * estimates on every runner. Missing estimates can share a project default. */
export function shardSuites<Suite extends string>(
  suites: readonly Suite[],
  count: number,
  estimate: (suite: Suite) => number = () => 1,
): Suite[][] {
  if (!Number.isSafeInteger(count) || count < 1 || count > suites.length)
    throw new Error("Each shard needs at least one suite.");
  if (new Set(suites).size !== suites.length) throw new Error("Expected distinct suite names.");

  // The explicit lexical tie-break keeps equal costs stable across locales
  // and independent of the order in which suites were registered.
  const jobs = [...suites].sort().map((suite) => {
    const cost = estimate(suite);
    if (!Number.isFinite(cost) || cost < 0) throw new Error("Invalid estimate for " + suite + ".");
    return { suite, cost };
  });
  const shards = Array.from({ length: count }, () => ({
    cost: 0,
    suites: [] as Suite[],
  }));
  for (const job of jobs.sort((a, b) => b.cost - a.cost)) {
    const target = shards.reduce((best, next) =>
      next.cost < best.cost || (next.cost === best.cost && next.suites.length < best.suites.length)
        ? next
        : best,
    );
    target.suites.push(job.suite);
    target.cost += job.cost;
  }
  return shards.map((shard) => shard.suites);
}
