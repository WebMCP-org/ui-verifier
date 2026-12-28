import * as React from "react";
import type { HealthReport as Health } from "../health/report.ts";
import type { Story } from "../health/inventory.ts";
import type { Issue } from "../health/scorecard.ts";

export interface Inspect {
  data: Health;
  book: string;
  byId: Map<string, Story>;
}

export type ActionProps = Pick<
  React.ComponentPropsWithoutRef<"button">,
  "onClick" | "aria-disabled" | "aria-pressed" | "aria-expanded" | "aria-controls" | "children"
> & {
  kind: "more" | "option" | "refresh" | "primary";
};

export interface FilterProps {
  label: string;
  query: string;
  set: (v: string) => void;
}

export interface NavigationProps {
  tabs: readonly string[];
  value: string;
  select: (value: string) => void;
  panel: (value: string) => React.ReactNode;
}

export interface ComparisonProps {
  label: string;
  /** The denominator can be zero when the source inventory is empty. */
  rows: readonly { label: string; count: number; total: number; text: string }[];
}

export interface DashboardOptions {
  books: Record<string, string>;
  ownerName?: (owner: string) => string;
  href?: (story: Story, book: string) => string | null;
  /** Link source evidence to the host's repository and reviewed revision. */
  sourceHref?: (path: string, line?: number) => string | undefined;
  coverageGroup?: (story: Story) => string;
  counterexample?: (issue: Issue) => boolean;
  replay?: (browser: string, suite: string) => string;
  verifyCommand?: string;
  Action?: React.ComponentType<ActionProps>;
  Search?: React.ComponentType<FilterProps>;
  Navigation?: React.ComponentType<NavigationProps>;
  /** Visible before reports open. A confirmed failure takes precedence. */
  Highlights?: React.ComponentType<{ data: Health; book: string }>;
  /** Render bar comparisons with the host's chart component. */
  Comparison?: React.ComponentType<ComparisonProps>;
  icons?: Partial<
    Record<"open" | "pass" | "refresh" | "download" | "warning" | "next", React.ReactNode>
  >;
}

export interface CheckView {
  filter: string;
  render: (query: string) => React.ReactNode;
}

/** Project checks join the landing page only when their results apply to this build. */
export type HealthCheck = {
  title: string;
  details: React.ReactNode;
} & (
  | { state: "passed" }
  | { state: "failed" | "review" | "pending"; explanation: string; action: string }
);

export interface DashboardExtras {
  summary?: readonly HealthCheck[];
  /** Short instructions for collecting the first results in this project. */
  setup?: React.ReactNode;
  overview?: React.ReactNode;
  help?: React.ReactNode;
  stale?: boolean;
  checks?: Record<string, CheckView>;
  focusReplay?: (sample: Health["verification"]["samples"][number], storyId: string) => boolean;
}

export const Configuration = React.createContext<DashboardOptions>({ books: {} });
export const Extensions = React.createContext<DashboardExtras>({});
export function useSettings() {
  const options = React.useContext(Configuration);
  return {
    ...options,
    owner: options.ownerName ?? ((id: string) => id),
    bookName: options.books,
    counterexample: options.counterexample ?? (() => false),
  };
}

export function Glyph({ name }: { name: keyof NonNullable<DashboardOptions["icons"]> }) {
  const glyph = useSettings().icons?.[name];
  return glyph ? (
    <span className="health-glyph" aria-hidden="true">
      {glyph}
    </span>
  ) : null;
}

export function Button({ kind, ...props }: ActionProps) {
  const { Action } = useSettings();
  return Action ? (
    <Action kind={kind} {...props} />
  ) : (
    <button type="button" className="health-button" {...props} />
  );
}

export function Filter(props: FilterProps) {
  const { Search } = useSettings();
  const { label, query, set } = props;
  return Search ? (
    <Search {...props} />
  ) : (
    <input
      type="search"
      className="health-search"
      aria-label={label}
      autoComplete="off"
      placeholder={label}
      value={query}
      onChange={(e) => set(e.currentTarget.value)}
    />
  );
}

export function DefaultNavigation({ tabs, value, select, panel }: NavigationProps) {
  return (
    <>
      <nav aria-label="Health reports" className="health-nav">
        {tabs.map((tab) => (
          <button
            type="button"
            className="health-button"
            key={tab}
            aria-pressed={value === tab}
            onClick={() => select(tab)}
          >
            {tab}
          </button>
        ))}
      </nav>
      <section aria-label={value}>{panel(value)}</section>
    </>
  );
}

function defaultLink(story: Story, book: string) {
  if (story.book !== book) return null;
  return "./?path=/story/" + encodeURIComponent(story.id);
}
export function groupBy<T, K extends string>(items: readonly T[], key: (item: T) => K) {
  const groups = new Map<K, [T, ...T[]]>();
  for (const item of items) {
    const name = key(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return groups;
}

export const number = (value: number) => value.toLocaleString("en-US");
export const pct = (part: number, total: number) =>
  total ? Math.round((100 * part) / total) + "%" : "—";
export const date = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export const shortFile = (path: string) => path.split("/").at(-1);
export const keyFor = (story: Pick<Story, "book" | "id">) => story.book + "/" + story.id;
export const matches = (query: string, value: string) =>
  value.toLowerCase().includes(query.trim().toLowerCase());
export function Source({ path, line }: { path: string; line?: number }) {
  const href = useSettings().sourceHref?.(path, line);
  const label = path + (line ? ":" + line : "");
  return (
    <code className="health-path">
      {href ? (
        <a target="_blank" rel="noreferrer" href={href}>
          {label}
        </a>
      ) : (
        label
      )}
    </code>
  );
}
export function StoryLink({
  story,
  book,
  children,
}: {
  story: Story;
  book: string;
  children?: React.ReactNode;
}) {
  const href = (useSettings().href ?? defaultLink)(story, book);
  const name = children ?? story.title + " / " + story.name;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {name}
      <Glyph name="open" />
    </a>
  ) : (
    <strong>{name}</strong>
  );
}
export function StoryRef({ story, book }: { story: Story; book: string }) {
  return (
    <div className="health-ref">
      <StoryLink story={story} book={book} />
      <Source path={story.path} line={story.line} />
    </div>
  );
}
export function Bar({ value, total }: { value: number; total: number }) {
  return (
    <span className="health-bar" aria-hidden="true">
      <span style={{ inlineSize: pct(value, total) }} />
    </span>
  );
}

export function MetricsTable({
  label,
  columns,
  children,
}: {
  label: string;
  columns: readonly string[];
  children: React.ReactNode;
}) {
  return (
    <table aria-label={label}>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function Breakdown({ label, rows, wide = false }: ComparisonProps & { wide?: boolean }) {
  const { Comparison } = useSettings();
  if (Comparison) return <Comparison label={label} rows={rows} />;
  return (
    <div
      className={wide ? "health-bars health-wide-labels" : "health-bars"}
      role="group"
      aria-label={label}
    >
      {rows.map((row) => (
        <div key={row.label}>
          <span>{row.label}</span>
          <Bar value={row.count} total={row.total} />
          <strong>{row.text}</strong>
        </div>
      ))}
    </div>
  );
}

export function Rows<T>({
  rows,
  render,
  identify,
}: {
  rows: T[];
  render: (r: T) => React.ReactNode;
  identify: (r: T) => string;
}) {
  const [count, setCount] = React.useState(15);
  return (
    <div className="health-rows">
      <p className="health-note" role="status">
        {rows.length
          ? number(Math.min(rows.length, count)) + " of " + number(rows.length)
          : "No matching entries"}
      </p>
      {rows.slice(0, count).map((item) => (
        <React.Fragment key={identify(item)}>{render(item)}</React.Fragment>
      ))}
      {rows.length > count && (
        <Button kind="more" onClick={() => setCount((c) => c + 30)}>
          Show {Math.min(30, rows.length - count)} more
        </Button>
      )}
    </div>
  );
}

export function Options({
  choices,
  value,
  onChange,
}: {
  choices: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="health-options">
      {choices.map((c) => (
        <Button key={c} kind="option" aria-pressed={value === c} onClick={() => onChange(c)}>
          {c}
        </Button>
      ))}
    </div>
  );
}
