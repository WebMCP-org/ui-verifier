import type { Story } from "./inventory.ts";
import { isCount, isMember, isRecord, records } from "../json.ts";

export interface StoryTest {
  id: string;
  state: "passed" | "failed" | "skipped";
  durationMs: number;
  retries: number;
}

export interface StoryRun<Book extends string = string> {
  book: Book;
  revision: string;
  shards: number;
  /** Tests without a unique match in the inventory, including some skipped stories. */
  unlinked: number;
  tests: StoryTest[];
}

export interface StoryShard extends Omit<StoryRun, "shards"> {
  schemaVersion: 1;
  shard: { index: number; count: number };
  incomplete: boolean;
}

function results(value: unknown): value is StoryTest[] {
  const ids = new Set<string>();
  return (
    records(value) &&
    value.every(({ id, state, durationMs, retries }) => {
      if (typeof id !== "string" || !id.trim() || ids.has(id)) return false;
      ids.add(id);
      return (
        isMember(["passed", "failed", "skipped"], state) && isCount(durationMs) && isCount(retries)
      );
    })
  );
}

/** The host can load a saved report from disk. Never mix runs or assign
 * two results to one story in a single book. */
export function validStoryRuns(value: unknown, revision: string): value is StoryRun[] {
  const books = new Set<string>();
  return (
    records(value) &&
    value.every((run) => {
      const { book, shards, unlinked, tests } = run;
      if (typeof book !== "string" || !book.trim() || books.has(book)) return false;
      books.add(book);
      return (
        run.revision === revision &&
        isCount(shards) &&
        shards > 0 &&
        isCount(unlinked) &&
        results(tests)
      );
    })
  );
}

/** Use one complete shard set per book. A partial run or a retry artifact
 * cannot silently replace a missing shard. Keep only the public fields. */
export function mergeStoryTests<Book extends string>(
  reports: readonly unknown[],
  books: readonly Book[],
  revision: string,
  stories: readonly Story<Book>[],
): StoryRun<Book>[] {
  const runs = new Map<Book, { run: StoryRun<Book>; indexes: Set<number> }>();
  for (const value of reports) {
    if (
      !isRecord(value) ||
      value.schemaVersion !== 1 ||
      !isMember(books, value.book) ||
      !isRecord(value.shard) ||
      !isCount(value.unlinked) ||
      !results(value.tests)
    )
      throw new Error("Invalid Storybook test report.");
    const {
      book,
      shard: { index, count },
      unlinked,
      tests,
    } = value;
    if (value.revision !== revision || value.incomplete !== false)
      throw new Error("Stale or incomplete Storybook test run for " + book + ".");
    if (!isCount(count) || !isCount(index) || index < 1 || index > count)
      throw new Error("Invalid Storybook test shard for " + book + ".");
    let entry = runs.get(book);
    if (!entry) {
      entry = {
        run: { book, revision, shards: count, unlinked: 0, tests: [] },
        indexes: new Set<number>(),
      };
      runs.set(book, entry);
    }
    const { run, indexes } = entry;
    if (run.shards !== count || indexes.has(index))
      throw new Error("Conflicting Storybook test shards for " + book + ".");
    indexes.add(index);
    run.unlinked += unlinked;
    for (const { id, state, durationMs, retries } of tests)
      run.tests.push({ id, state, durationMs, retries });
  }

  const merged = books.flatMap((book) => {
    const entry = runs.get(book);
    if (!entry) return [];
    if (entry.run.shards !== entry.indexes.size)
      throw new Error("Missing Storybook test shards for " + book + ".");
    entry.run.tests.sort((a, b) => a.id.localeCompare(b.id));
    return [entry.run];
  });
  if (!validStoryRuns(merged, revision))
    throw new Error("Ambiguous Storybook test results. Use a separate report for each project.");
  // IDs supplied by test metadata can belong to a different project or
  // originate outside the inventory. Do not publish those values.
  const available = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { book, id } of stories) {
    const key = book + "/" + id;
    if (available.has(key)) ambiguous.add(key);
    available.add(key);
  }
  for (const run of merged) {
    run.tests = run.tests.filter(({ id }) => {
      const key = run.book + "/" + id;
      if (available.has(key) && !ambiguous.has(key)) return true;
      run.unlinked++;
      return false;
    });
    if (!isCount(run.unlinked)) throw new Error("Invalid Storybook test count.");
  }
  return merged;
}
