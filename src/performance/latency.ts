import type { Finding } from "../policy/report.ts";

/** Observations for a single, explicitly enumerated fan-out. No renderer assumptions. */
export function checkSelection<S extends Record<string, unknown>>(spec: {
  subject: string;
  before: Readonly<S>;
  after: Readonly<S>;
  dependencies: readonly (keyof S)[];
  select: (state: Readonly<S>) => unknown;
  subscribers: readonly string[];
  limit: number;
}): Finding[] {
  const { subject, before, after, dependencies, select, subscribers, limit } = spec;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter(
    (key) =>
      !Object.is(before[key], after[key]) ||
      Object.hasOwn(before, key) !== Object.hasOwn(after, key),
  );
  const common = {
    subject,
    method: "bounded" as const,
    scope: "One declared change and a direct subscription list",
    assumptions: [
      "Pure selector on immutable records. Each named subscriber invalidates once on an Object.is change.",
    ],
  };
  const blocked = (reason: string): Finding => ({
    ...common,
    ruleId: "PF01",
    outcome: "unknown",
    summary: "The independent change was not exercised.",
    reason,
  });
  if (
    !changed.length ||
    changed.some((key) => dependencies.includes(key)) ||
    dependencies.some((key) => !Object.hasOwn(before, key))
  ) {
    const evidence = blocked(
      "Provide a reachable pair differing only outside the declared dependencies.",
    );
    return [evidence, { ...evidence, ruleId: "PF02" }];
  }
  const equal = Object.is(select(before), select(after));
  const selection: Finding = {
    ...common,
    ruleId: "PF01",
    outcome: equal ? "pass" : "fail",
    summary: equal
      ? "Selection identity survived the change."
      : "An unrelated change replaced the selected value.",
    expected: "Same selection by Object.is",
    observed: equal ? "Same selection" : "New selection",
    coverage: { pairs: 1 },
    ...(!equal && { witness: { changed, dependencies } }),
  };
  if (
    !subscribers.length ||
    new Set(subscribers).size !== subscribers.length ||
    !Number.isInteger(limit) ||
    limit < 0
  ) {
    return [
      selection,
      {
        ...blocked("Declare distinct subscribers and a non-negative integer limit."),
        ruleId: "PF02",
        summary: "The subscriber graph is incomplete.",
      },
    ];
  }
  const invalidated = equal ? 0 : subscribers.length;
  return [
    selection,
    {
      ...common,
      ruleId: "PF02",
      outcome: invalidated <= limit ? "pass" : "fail",
      summary: "Direct subscriber invalidations under the declared identity rule.",
      expected: "At most " + limit,
      observed: String(invalidated),
      coverage: { subscribers: subscribers.length, invalidated },
      ...(invalidated > limit && { witness: { changed, subscribers } }),
    },
  ];
}

function rank(sorted: number[], fraction: number) {
  return sorted[Math.ceil(fraction * sorted.length) - 1];
}

export function distribution(samples: readonly number[]) {
  if (!samples.length || !samples.every(Number.isFinite))
    throw new Error("Expected finite samples.");
  const sorted = [...samples].sort((a, b) => a - b);
  const count = samples.length;
  const median = (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
  return { count, median, p95: rank(sorted, 0.95) };
}

export interface TimingPair {
  first: "base" | "candidate";
  base: number;
  candidate: number;
}

/** This describes one lab run. A baseline change requires separate review and replication. */
export function compareLatency(
  subject: string,
  pairs: readonly TimingPair[],
  limit?: number,
): Finding {
  const result: Finding = {
    subject,
    ruleId: "latency",
    method: "measurement",
    scope: "Paired production input to visible outcome in milliseconds",
    outcome: "unknown",
    summary: "Advisory laboratory measurement.",
    coverage: { pairs: pairs.length },
    assumptions: ["Matched builds, warmups and one runner. The p95 is a nearest-rank estimate."],
  };
  if (
    pairs.length < 30 ||
    pairs.some(
      ({ first, base, candidate }, index) =>
        !["base", "candidate"].includes(first) ||
        first === pairs[index - 1]?.first ||
        ![base, candidate].every((value) => Number.isFinite(value) && value >= 0),
    )
  ) {
    return {
      ...result,
      reason: "Collect at least 30 valid, alternating base and candidate pairs.",
    };
  }
  const deltas = pairs.map((p) => p.candidate - p.base).sort((a, b) => a - b);
  const lower = rank(deltas, 0.25),
    upper = rank(deltas, 0.75);
  const orderMedian = (first: string) =>
    distribution(pairs.filter((p) => p.first === first).map((p) => p.candidate - p.base)).median;
  const byOrder = [orderMedian("base"), orderMedian("candidate")];
  const base = distribution(pairs.map((p) => p.base)),
    candidate = distribution(pairs.map((p) => p.candidate));
  result.observed =
    "Median " +
    base.median.toFixed(2) +
    " → " +
    candidate.median.toFixed(2) +
    " ms. p95 " +
    base.p95.toFixed(2) +
    " → " +
    candidate.p95.toFixed(2) +
    " ms.";
  result.witness = {
    base,
    candidate,
    delta: distribution(deltas),
    lowerQuartile: lower,
    upperQuartile: upper,
    baseFirst: byOrder[0],
    candidateFirst: byOrder[1],
  };
  if (limit === undefined || !Number.isFinite(limit) || limit < 0)
    return {
      ...result,
      reason:
        "No reviewed regression tolerance in milliseconds. Repeat the baseline before selecting one.",
    };
  result.expected = "Paired overhead at most " + limit + " ms in both orders.";
  if (Math.min(lower, ...byOrder) > limit)
    return {
      ...result,
      outcome: "fail",
      summary: "Over the advisory tolerance in this run. Repeat independently.",
    };
  if (Math.max(upper, ...byOrder) <= limit)
    return { ...result, outcome: "pass", summary: "Within the advisory tolerance in this run." };
  return {
    ...result,
    reason: "The two order medians or the middle half of paired samples straddle the tolerance.",
  };
}
