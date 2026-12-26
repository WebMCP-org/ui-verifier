import * as React from "react";
import { componentResults } from "../health/behavior.ts";
import type { StoryTest } from "../health/report.ts";
import type { Story } from "../health/inventory.ts";
import {
  type Inspect,
  Filter,
  Options,
  Rows,
  StoryRef,
  groupBy,
  keyFor,
  matches,
  number,
  shortFile,
  useSettings,
} from "./components.tsx";

function subject({ component }: Story) {
  if (!component) return "";
  return component.kind === "literal"
    ? component.name
    : component.name + " from " + component.module;
}

function testLabel(test: StoryTest | undefined) {
  if (!test) return "No test result";
  const { state, durationMs, retries } = test;
  if (state === "skipped") return "Test skipped";
  const retried = retries ? " · " + number(retries) + (retries === 1 ? " retry" : " retries") : "";
  return "Test " + state + " · " + number(durationMs) + " ms" + retried;
}

function StoryControls({ controls }: { controls: NonNullable<Story["controls"]> }) {
  const { names, generated, render } = controls;
  const explicit = generated ? names.filter((name) => !generated.includes(name)) : names;
  return (
    <>
      {render === "fixed" && <span className="health-path">Review controls</span>}
      {explicit.length > 0 && <span className="health-path">Controls · {explicit.join(", ")}</span>}
      {generated && (
        <span className="health-path">Generated controls · {generated.join(", ")}</span>
      )}
    </>
  );
}

export function Stories({ data, book }: Inspect) {
  const { bookName, owner } = useSettings();
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("All");
  const all = data.inventory.stories;
  const books = new Set(data.storyRuns?.map((r) => r.book));
  const results = React.useMemo(
    () =>
      new Map(
        data.storyRuns?.length
          ? componentResults(data).flatMap(({ rows }) =>
              rows.map(({ story, test }) => [story, test] as const),
            )
          : [],
      ),
    [data],
  );
  const controlled = all.filter((s) => s.controls);
  const generated = controlled.filter((s) => s.controls?.generated?.length).length;
  const fixed = controlled.filter((s) => s.controls?.render === "fixed").length;
  const filters: Record<string, (s: Story) => boolean> = {
    All: () => true,
    ...Object.fromEntries(
      Object.entries(bookName).map(([id, label]) => [label, (s: Story) => s.book === id]),
    ),
    "No play": (s) => !s.play,
    "No local check": (s) => s.play && !s.assertion,
    Controls: (s) => !!s.controls,
    ...(generated ? { "Generated controls": (s: Story) => !!s.controls?.generated?.length } : {}),
    "Review controls": (s) => s.controls?.render === "fixed",
  };
  if (books.size) {
    filters.Failed = (s) => results.get(s)?.state === "failed";
    filters.Retried = (s) => !!results.get(s)?.retries;
    filters["No result"] = (s) => books.has(s.book) && !results.get(s);
    filters.Skipped = (s) => results.get(s)?.state === "skipped";
  }
  const rows = all.filter(
    (s) =>
      filters[view]?.(s) &&
      matches(
        query,
        [s.name, s.title, s.id, s.owner, s.path, subject(s), ...(s.controls?.names ?? [])].join(
          " ",
        ),
      ),
  );
  const groups = [...groupBy(rows, (s) => s.path)].sort(
    (a, b) => b[1].filter((s) => !s.play).length - a[1].filter((s) => !s.play).length,
  );
  return (
    <>
      <h2>Find a story</h2>
      <p>
        Look for interactive examples without a play function. A play function runs steps such as
        clicking a button or typing into a field.
      </p>
      <p>
        We found controls in {number(controlled.length)} stories.
        {generated > 0 && ` Of those, ${number(generated)} use generated controls.`}
        {fixed > 0 &&
          ` Check the ${number(fixed)} fixed renders in the browser to see whether changing a control updates the example.`}
      </p>
      <div className="health-controls">
        <Filter label="Title, component, package, ID or control" query={query} set={set} />
        <Options choices={Object.keys(filters)} value={view} onChange={choose} />
      </div>
      {view === "No local check" && (
        <p className="health-note">
          These play functions have no direct assertion or throw. Some set up a state or delegate
          checks to a helper.
        </p>
      )}
      <p className="health-note health-story-count">
        {number(rows.length)} {rows.length === 1 ? "story" : "stories"} in {number(groups.length)}{" "}
        {groups.length === 1 ? "file" : "files"}. Files with the most examples without play
        functions appear first.
      </p>
      <Rows
        rows={groups}
        identify={(g) => g[0]}
        render={([path, stories]) => {
          const played = stories.filter((s) => s.play).length;
          return (
            <details>
              <summary>
                <span>
                  {stories[0].title}
                  <small>
                    {owner(stories[0].owner)} · {shortFile(path)}
                  </small>
                </span>
                <strong>
                  {played}/{stories.length} play
                </strong>
              </summary>
              {stories[0].component && (
                <p className="health-note">
                  Declared component <code>{subject(stories[0])}</code>
                </p>
              )}
              {stories.map((story) => (
                <div className="health-line" key={keyFor(story)}>
                  <StoryRef story={story} book={book} />
                  <small>
                    {story.play
                      ? story.assertion
                        ? "Direct check"
                        : "Play · no local check"
                      : "No play"}
                    {books.has(story.book) && (
                      <span className="health-path">{testLabel(results.get(story))}</span>
                    )}
                    {story.controls && <StoryControls controls={story.controls} />}
                  </small>
                </div>
              ))}
            </details>
          );
        }}
      />
    </>
  );
}
