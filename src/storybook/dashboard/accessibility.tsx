import * as React from "react";
import {
  type Inspect,
  Rows,
  StoryRef,
  groupBy,
  matches,
  number,
  useSettings,
  Extensions,
} from "./common.tsx";
import { contextNames } from "../health/accessibility.ts";
export function Accessibility({ data, book, byId, query }: Inspect & { query: string }) {
  const { focusReplay } = React.useContext(Extensions);
  const { bookName, verifyCommand } = useSettings();
  const { samples } = data.verification;
  const [open, setOpen] = React.useState("");
  const rows = samples
    .flatMap((s) =>
      s.issues
        .filter((i) => i.rule === "axe")
        .flatMap((i) =>
          (i.contexts ?? [{ key: "other" as const, count: undefined }]).map(({ key, count }) => {
            const id = s.kind + "/" + i.id;
            const story = byId.get(id);
            const state =
              i.status === "unknown"
                ? "Unresolved"
                : i.status === "error"
                  ? "Error"
                  : i.experimental
                    ? "Experimental warning"
                    : "Reported failure";
            const label = key === "other" ? i.summary : contextNames[key];
            const replay =
              key === "emptyTabStop" && i.check === "aria-hidden-focus" && focusReplay?.(s, i.id);
            return { s, i, key, count, id, story, label, state, replay };
          }),
        ),
    )
    .filter(({ i, s, state, label, story, replay }) =>
      matches(
        query,
        [
          state,
          label,
          i.check,
          i.owner,
          i.summary,
          i.id,
          story?.name,
          story?.title,
          s.kind,
          bookName[s.kind],
          s.theme,
          s.width,
          s.browser,
          replay ? "keyboard replay" : "",
        ].join(" "),
      ),
    );
  const groups = [...groupBy(rows, (r) => [r.i.status, r.i.check, r.key, r.state].join("/"))]
    .map(([key, entries]) => ({
      key,
      entries,
      stories: [...groupBy(entries, (r) => r.id)],
      total: entries.every((r) => r.count !== undefined)
        ? entries.reduce((n, r) => n + (r.count ?? 0), 0)
        : undefined,
    }))
    .sort(
      (a, b) =>
        Number(a.entries[0]!.i.status === "unknown") -
          Number(b.entries[0]!.i.status === "unknown") || b.stories.length - a.stories.length,
    );
  if (!samples.length)
    return (
      <p className="health-accessibility">
        No axe results attached.
        {verifyCommand && (
          <>
            {" "}
            Run <code>{verifyCommand}</code> to inspect findings.
          </>
        )}
      </p>
    );
  return (
    <section className="health-accessibility" aria-label="Accessibility findings">
      <p className="health-note">
        Each group counts a story once. Element counts include each scenario.
        {focusReplay &&
          " A keyboard replay checks a separate path through the same story and leaves the axe result open."}
      </p>
      <Rows
        rows={groups}
        identify={(g) => g.key}
        render={({ key, entries, stories, total }) => {
          const { label, state, i } = entries[0]!;
          const replays = stories.filter(([, items]) => items.some((r) => r.replay)).length;
          return (
            <details
              name="accessibility-check"
              open={open === key}
              onToggle={(e) => {
                if (e.currentTarget.open) setOpen(key);
                else setOpen((prev) => (prev === key ? "" : prev));
              }}
            >
              <summary>
                <span>
                  {label}
                  <small>
                    {state} · {i.check ?? "axe"}
                    {total !== undefined &&
                      " · " + number(total) + (total === 1 ? " element" : " elements")}
                    {replays > 0 && " · " + number(replays) + " with keyboard replay"}
                  </small>
                </span>
                <strong>
                  {number(stories.length)} {stories.length === 1 ? "story" : "stories"}
                </strong>
              </summary>
              {open === key && (
                <>
                  <p>
                    {i.summary} · Owner {i.owner}
                  </p>
                  {i.check === "aria-hidden-focus" && (
                    <p>
                      Check where Tab and Shift+Tab settle. An empty stop can redirect focus. See{" "}
                      <a
                        href="https://www.w3.org/WAI/standards-guidelines/act/rules/6cfa84/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        W3C focus guidance
                      </a>
                      .
                    </p>
                  )}
                  {i.check === "label-content-name-mismatch" && (
                    <p>
                      Try speaking the visible label. Distinguish words used to activate the control
                      from decorative initials or the date on an icon. See{" "}
                      <a
                        href="https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Label in Name
                      </a>
                      .
                    </p>
                  )}
                  {i.check === "color-contrast" && (
                    <p>
                      Inspect the rendered foreground and background at the reported size. Bring
                      clipped text into view and check the lowest contrast where layers overlap.
                    </p>
                  )}
                  <Rows
                    rows={stories}
                    identify={([id]) => id}
                    render={([id, items]) => {
                      const { story } = items[0]!;
                      return (
                        <div>
                          {story ? <StoryRef story={story} book={book} /> : <code>{id}</code>}
                          <p className="health-note">
                            {bookName[items[0]!.s.kind]} ·{" "}
                            {items
                              .map(
                                ({ s, count }) =>
                                  s.width +
                                  " " +
                                  s.theme +
                                  (count === undefined ? "" : " × " + count) +
                                  (s.revision !== data.revision ? " (earlier)" : ""),
                              )
                              .join(" · ")}
                            {items.some((r) => r.replay) &&
                              " · Keyboard replay passed on " +
                                items.find((r) => r.replay)!.s.browser}
                          </p>
                        </div>
                      );
                    }}
                  />
                </>
              )}
            </details>
          );
        }}
      />
    </section>
  );
}
