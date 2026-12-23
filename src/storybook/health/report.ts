import { createHash } from "node:crypto";
import { browserCoverage } from "./behavior.ts";
import { readEvidence, type BrowserPlan, type Evidence, type EvidenceOptions } from "./evidence.ts";
import { storyInventory, type Story } from "./inventory.ts";
import { styleInventory, type StyleOptions } from "./styles.ts";
import { layoutInventory, type LayoutOptions } from "./layout.ts";
import type { Source } from "./source.ts";

export interface HealthOptions<Book extends string> {
  /** Stable names for the independent Storybook indexes in this report. */
  books: readonly Book[];
  files: readonly Source[];
  /** Return undefined for files outside the story globs. */
  storyBook: (file: Source) => Book | undefined;
  styles: StyleOptions;
  layout?: LayoutOptions;
  /** Include test harnesses, configuration and lockfiles in the build identity. */
  revision?: string;
  plan?: BrowserPlan;
  evidence?: Pick<EvidenceOptions<Book>, "scorecard" | "runs" | "structure"> & { folder: string };
}

export interface HealthReport<Book extends string = string> {
  schemaVersion: 1;
  collectedAt: string;
  revision: string;
  inventory: { stories: Story<Book>[]; duplicates: string[][]; unsupported: string[] };
  styles: ReturnType<typeof styleInventory>;
  layout?: ReturnType<typeof layoutInventory>;
  verification: Evidence<Book>;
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
  const assigned = new Map<Source, Book>();
  for (const file of files) {
    const book = storyBook(file);
    if (book === undefined) continue;
    if (!books.includes(book)) throw new Error("Unknown Storybook for " + file.path);
    assigned.set(file, book);
  }
  const revision = options.revision ?? sourceRevision(files);
  const verification: Evidence<Book> = evidence
    ? readEvidence(evidence.folder, { books, plan, ...evidence, revision })
    : {
        samples: [],
        structure: [],
        matches: { compared: 0, groups: [] },
        platform: [],
        problems: [],
      };
  return {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    revision,
    inventory: storyInventory([...assigned.keys()], (file) => assigned.get(file)!),
    styles: styleInventory(files, styles),
    ...(options.layout && { layout: layoutInventory(files, options.layout) }),
    verification,
    behavior: browserCoverage(verification.platform, revision, books, plan),
  };
}
