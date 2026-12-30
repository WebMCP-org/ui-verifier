import type { Options } from "../storybook/inputs.ts";
import { validateScreen } from "../storybook/screen.ts";
import type { KeyboardEvidence } from "./keyboard.ts";
import { readKeyboard } from "./keyboard-reader.ts";
import type { PlannedStep } from "./screens.ts";
import { readCalibration, type CalibrationHealth, type CalibrationSource } from "./calibration.ts";
import { readComparison, type ComparisonHealth, type ComparisonSource } from "./comparison.ts";
export type { CalibrationSource, CalibrationHealth, ComparisonSource, ComparisonHealth };
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeStoryTests, type StoryRun } from "./story-tests.ts";
import { browserCoverage } from "./behavior.ts";
import { readEvidence, type BrowserPlan, type Evidence, type EvidenceOptions } from "./evidence.ts";
import { storyInventory, type ControlSource } from "./inventory.ts";
import { styleInventory, type StyleOptions } from "./styles.ts";
import { layoutInventory, type LayoutOptions } from "./layout.ts";
import type { Source } from "./source.ts";
import type { MarkupReport } from "../docs/markup.ts";

export type { StoryRun, StoryTest } from "./story-tests.ts";

export interface HealthOptions<Book extends string> {
  /** Stable names for the independent Storybook indexes in this report. */
  books: readonly Book[];
  files: readonly Source[];
  /** Return undefined for files outside the story globs. */
  storyBook: (file: Source) => Book | undefined;
  /** Optional project defaults and generated inputs for each CSF file. */
  controlSource?: ControlSource<Book>;
  styles: StyleOptions;
  layout?: LayoutOptions;
  /** Include test harnesses, configuration and lockfiles in the build identity. */
  revision?: string;
  plan?: BrowserPlan;
  /** Reuse the addon targets so a missing story or scan leaves a visible gap. */
  screenTargets?: Partial<Record<Book, NonNullable<Options["targets"]>>>;
  evidence?: Pick<
    EvidenceOptions<Book>,
    "scorecard" | "focusedScorecard" | "runs" | "structure"
  > & {
    folder: string;
    calibration?: CalibrationSource;
    comparison?: ComparisonSource<Book>;
    /** Vitest Storybook reporter files relative to the evidence folder. */
    storyTests?: readonly string[];
    /** Saved keyboard scans with a book ID and a matching source revision. */
    keyboard?: readonly string[];
  };
}

export interface HealthReport<Book extends string = string> {
  schemaVersion: 2;
  collectedAt: string;
  revision: string;
  inventory: ReturnType<typeof storyInventory<Book>>;
  styles: ReturnType<typeof styleInventory>;
  layout?: ReturnType<typeof layoutInventory>;
  /** Omit for projects without markup checks. null means inputs are missing. */
  markup?: MarkupReport | null;
  verification: Evidence<Book>;
  screenPlan?: PlannedStep[];
  calibration?: CalibrationHealth;
  comparison?: ComparisonHealth;
  storyRuns?: StoryRun<Book>[];
  keyboard?: KeyboardEvidence[];
  behavior: ReturnType<typeof browserCoverage>;
}

/** Hash inputs, not a git ref. Dirty workspaces need their own identity too. */
export function sourceRevision(
  files: readonly Source[],
  extra: readonly { path: string; text: string | Uint8Array }[] = [],
) {
  const hash = createHash("sha256");
  for (const file of [...files, ...extra].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    const bytes = Buffer.byteLength(file.text);
    hash.update(JSON.stringify([file.path, bytes])).update(file.text);
  }
  return hash.digest("hex").slice(0, 16);
}

export function collectHealth<Book extends string>(
  options: HealthOptions<Book>,
): HealthReport<Book> {
  const { books, files, storyBook, styles, evidence, plan = { engines: {}, suites: {} } } = options;
  if (
    !books.length ||
    books.some((v) => !v || v.includes("/")) ||
    new Set(books).size !== books.length
  )
    throw new Error("Expected distinct nonempty Storybook names without slashes.");
  const inventory = storyInventory<Book>(
    files,
    (file) => {
      const book = storyBook(file);
      if (book !== undefined && !books.includes(book))
        throw new Error("Unknown Storybook for " + file.path);
      return book;
    },
    options.controlSource,
  );
  const screenPlan: PlannedStep[] = [];
  const plans = [];
  for (const book of Object.keys(options.screenTargets ?? {}))
    if (!books.some((key) => key === book)) throw new Error("Unknown screen Storybook " + book);
  for (const book of books) {
    for (const [id, target] of Object.entries(options.screenTargets?.[book] ?? {})) {
      if (target.screen === undefined) continue;
      if (!id.trim()) throw new Error("Missing screen story ID.");
      for (const step of validateScreen(target.screen)) screenPlan.push({ book, id, ...step });
      plans.push({ path: "screen/" + book + "/" + id, text: JSON.stringify(target.screen) });
    }
  }
  const revision = options.revision ?? sourceRevision(files, plans);
  const verification: Evidence<Book> = evidence
    ? readEvidence(evidence.folder, { books, plan, ...evidence, revision })
    : {
        samples: [],
        structure: [],
        matches: { compared: 0, groups: [] },
        platform: [],
        problems: [],
      };
  let storyRuns: StoryRun<Book>[] | undefined;
  if (evidence?.storyTests?.length) {
    const shards = evidence.storyTests.map((path): unknown => {
      try {
        return JSON.parse(readFileSync(join(evidence.folder, path), "utf8"));
      } catch {
        return null;
      }
    });
    try {
      storyRuns = mergeStoryTests(shards, books, revision, inventory.stories);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      verification.problems.push(error.message);
    }
  }
  let keyboard: KeyboardEvidence[] | undefined;
  if (evidence?.keyboard?.length) {
    const ids = new Set(inventory.stories.map(({ book, id }) => book + "/" + id));
    const files = new Set(evidence.keyboard.map((file) => join(evidence.folder, file)));
    keyboard = [...files].map((file) => readKeyboard(file, revision, ids));
  }
  return {
    schemaVersion: 2,
    ...(keyboard && { keyboard }),
    ...(storyRuns && { storyRuns }),
    ...(screenPlan.length && { screenPlan }),
    ...(evidence?.calibration && {
      calibration: readCalibration(
        evidence.folder,
        revision,
        inventory.stories,
        evidence.calibration,
        plan.engines,
        verification.problems,
      ),
    }),
    ...(evidence?.comparison && {
      comparison: readComparison(
        evidence.folder,
        revision,
        inventory.stories,
        evidence.comparison,
        verification.problems,
      ),
    }),
    collectedAt: new Date().toISOString(),
    revision,
    inventory,
    styles: styleInventory(files, styles),
    ...(options.layout && { layout: layoutInventory(files, options.layout) }),
    verification,
    behavior: browserCoverage(verification.platform, revision, books, plan),
  };
}
