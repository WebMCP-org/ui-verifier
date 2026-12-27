import { isStringList, records } from "../json.ts";

export interface Viewport {
  width: number;
  height: number;
}

/** Order shared by the browser runner and consumers validating saved runs. */
export function viewportSignals(viewports: readonly Viewport[]) {
  if (
    !records(viewports) ||
    !viewports.length ||
    viewports.length > 5 ||
    viewports.some(
      (v) => ![v.width, v.height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 8192),
    )
  )
    throw new Error("Specify one to five viewports with dimensions from 1 to 8192.");
  const sizes = viewports.map(({ width, height }) => `${width}×${height}`);
  if (!distinct(sizes)) throw new Error("Specify distinct viewports.");
  return sizes.flatMap((size) =>
    ["opening image", "final image", "final accessibility tree"].map((name) => size + " " + name),
  );
}

/** Each sample measures the same signals in the same order, in a fresh run. */
export interface ComparisonInput {
  signals: readonly string[];
  observations: readonly { id: string; samples: readonly (readonly string[])[] }[];
}

export interface DifferenceGroup {
  /** Exactly the signals that reliably distinguish every pair in this group. */
  indices: number[];
  count: number;
  example: [string, string];
}

function distinct(names: readonly string[]) {
  return (
    isStringList(names) &&
    names.every((s) => s.trim() && s === s.trim()) &&
    new Set(names).size === names.length
  );
}

/** Zero is reserved for a measurement that changed between repeats. Intern
 * values per signal so the comparison neither retains nor publishes content. */
function classify({ signals, observations }: ComparisonInput) {
  if (!distinct(signals) || !signals.length || signals.length > 16)
    throw new Error("Specify 1 to 16 distinct signal names.");
  if (
    !records(observations) ||
    observations.length < 2 ||
    !distinct(observations.map((row) => row.id))
  )
    throw new Error("Specify at least two distinct story IDs.");
  const repeats = observations[0]?.samples?.length ?? 0;
  const classes = signals.map(() => new Map<string, number>());
  const variable = signals.map((): string[] => []);
  const rows = observations.map(({ id, samples }) => {
    if (!Array.isArray(samples) || samples.length !== repeats || repeats < 2)
      throw new Error("Expected the same number of repeats (at least two) for every story.");
    for (const sample of samples) {
      if (
        !isStringList(sample) ||
        sample.length !== signals.length ||
        sample.some((s) => !s.trim() || s.trim() === "unavailable")
      )
        throw new Error("Missing measurements for " + id);
    }
    const values = classes.map((ids, column) => {
      const value = samples[0]?.[column];
      if (value === undefined) throw new Error("Missing measurement.");
      if (!samples.every((sample) => sample[column] === value)) {
        variable[column]?.push(id);
        return 0;
      }
      const key = ids.get(value) ?? ids.size + 1;
      ids.set(value, key);
      return key;
    });
    return { id, values };
  });
  return { repeats, rows, variable };
}

/** A pair is unresolved by a selection if every reliable difference is
 * outside that selection. A subset sum counts these for every selection in
 * O(k 2^k) time after grouping, independent of the number of story pairs. */
function minimalSets(counts: number[], indices: (mask: number) => number[]) {
  const all = counts.length - 1;
  for (let bit = 1; bit <= all; bit <<= 1) {
    for (let mask = 0; mask <= all; mask++) {
      if (mask & bit) counts[mask] = (counts[mask] ?? 0) + (counts[mask ^ bit] ?? 0);
    }
  }
  const minimal = [];
  for (let keep = 1; keep <= all; keep++) {
    const rest = all ^ keep;
    if (counts[rest]) continue;
    const chosen = indices(keep);
    if (chosen.every((i) => counts[rest | (1 << i)])) minimal.push(chosen);
  }
  return minimal;
}

interface Profile {
  id: string;
  values: number[];
}

function differences(left: Profile, right: Profile) {
  let mask = 0;
  for (const [i, value] of left.values.entries()) {
    const other = right.values[i];
    if (value && other && value !== other) mask |= 1 << i;
  }
  return mask;
}

/** Compare observations, never inferring behavioral equivalence from a match.
 * Only two stable, unequal readings can distinguish a pair. The report keeps
 * one concrete example per difference pattern instead of a quadratic table. */
export function compareStories(input: ComparisonInput) {
  const { repeats, rows, variable } = classify(input);
  const signals = [...input.signals];
  const indices = (mask: number) => signals.flatMap((_, i) => (mask & (1 << i) ? [i] : []));
  const grouped = new Map<number, DifferenceGroup>();
  for (const [a, left] of rows.entries()) {
    for (let b = a + 1; b < rows.length; b++) {
      const right = rows[b];
      if (!right) throw new Error("Missing story.");
      const mask = differences(left, right);
      const group = grouped.get(mask);
      if (group) group.count++;
      else grouped.set(mask, { indices: indices(mask), count: 1, example: [left.id, right.id] });
    }
  }
  const counts = Array<number>(1 << signals.length).fill(0);
  const groups = [];
  for (const [mask, group] of [...grouped].sort(([a], [b]) => a - b)) {
    counts[mask] = group.count;
    groups.push(group);
  }
  return {
    signals,
    repeats,
    variable,
    profiles: rows,
    groups,
    stories: rows.length,
    pairs: (rows.length * (rows.length - 1)) / 2,
    unresolved: counts[0] ?? 0,
    /** Inclusion-minimal subsets that distinguish all measured pairs. */
    minimal: minimalSets(counts, indices),
  };
}

export type StoryComparison = ReturnType<typeof compareStories>;

/** Iterate all unresolved pairs without materializing a quadratic report.
 * Filter to specific stories in a large book or stop at a page boundary. */
export function* unresolvedPairs(
  comparison: StoryComparison,
  selected: readonly number[],
  include?: ReadonlySet<string>,
) {
  const { groups, unresolved } = selectSignals(comparison, selected);
  if (!unresolved) return;
  const pending = new Map(
    groups.map((group) => [group.indices.reduce((m, i) => m | (1 << i), 0), group.indices]),
  );
  for (const [a, left] of comparison.profiles.entries()) {
    for (let b = a + 1; b < comparison.profiles.length; b++) {
      const right = comparison.profiles[b];
      if (!right || (include && !include.has(left.id) && !include.has(right.id))) continue;
      const indices = pending.get(differences(left, right));
      if (indices) yield { ids: [left.id, right.id] as const, indices };
    }
  }
}

/** Evaluate a proposed measurement budget without reloading raw captures. */
export function selectSignals(comparison: StoryComparison, selected: readonly number[]) {
  const keep = new Set(selected);
  if (
    keep.size !== selected.length ||
    Array.from(keep).some((i) => !Number.isInteger(i) || i < 0 || i >= comparison.signals.length)
  )
    throw new Error("Select distinct signal indices in this comparison.");
  const groups = comparison.groups.filter((group) => !group.indices.some((i) => keep.has(i)));
  const unresolved = groups.reduce((sum, group) => sum + group.count, 0);
  return { unresolved, distinguished: comparison.pairs - unresolved, groups };
}
