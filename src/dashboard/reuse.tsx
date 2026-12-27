import { Structure } from "./structure.tsx";
import * as React from "react";
import { Journeys } from "./journeys.tsx";
import type { Story } from "../health/inventory.ts";
import {
  type Inspect,
  Filter,
  Options,
  Rows,
  Source,
  StoryRef,
  keyFor,
  matches,
  number,
  useSettings,
} from "./components.tsx";

export function Reuse({ data, book, byId }: Inspect) {
  const { bookName, verifyCommand } = useSettings();
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("Rendered");
  const { matches: images } = data.verification;
  const code = data.inventory.duplicates;
  const inline = data.inventory.inline;
  const rules = view === "Inline" ? inline.repeated : data.styles.repeated;
  const pictures = new Map(images.groups.map((g) => [g.stories[0], g.accessibility]));
  const groups = (view === "Rendered" ? images.groups.map((g) => g.stories) : code)
    .map((g) => g.map((k) => byId.get(k)).filter((s): s is Story => Boolean(s)))
    .filter(
      (g): g is [Story, Story, ...Story[]] =>
        g.length > 1 && g.some((s) => matches(query, s.title + " " + s.name + " " + s.id)),
    );
  return (
    <>
      <h2>Review for reuse</h2>
      <p>
        Compare behavior before merging examples. A shared opening screen can lead to different
        keyboard, accessibility or failure cases.
      </p>
      <div className="health-controls">
        <Filter label="Filter by story, selector or file" query={query} set={set} />
        <Options
          choices={[
            "Rendered",
            ...(data.comparison ? ["Journeys"] : []),
            "Source",
            "CSS",
            "Inline",
            ...(data.verification.structure.length ? ["Layout"] : []),
          ]}
          value={view}
          onChange={choose}
        />
      </div>
      {view === "Journeys" && data.comparison ? (
        <Journeys
          key={data.collectedAt}
          report={data.comparison}
          book={book}
          byId={byId}
          query={query}
        />
      ) : view === "Layout" ? (
        <Structure data={data} book={book} byId={byId} query={query} />
      ) : view === "CSS" || view === "Inline" ? (
        <>
          {view === "Inline" ? (
            <p className="health-note">
              {number(inline.repeated.reduce((sum, g) => sum + g.hits.length, 0))} of{" "}
              {number(inline.checked)} static layouts repeat in story files. These groups match at
              least two layout declarations in order. The scan covers direct JSX styles with string
              values and literal HTML templates. Dynamic styles and shared variables are outside
              this count.
            </p>
          ) : (
            <p className="health-note">
              Three or more identical declarations in the same order across multiple files. Check
              the context and ownership of each selector before extracting a recipe.
            </p>
          )}
          <Rows
            rows={rules.filter((r) =>
              matches(
                query,
                r.value + " " + r.hits.map((h) => h.path + " " + h.selector).join(" "),
              ),
            )}
            identify={(r) => r.value}
            render={(r) => (
              <details>
                <summary>
                  <span>
                    <code>{r.value.split("; ").slice(0, 3).join(" · ")}</code>
                    <small>
                      {r.hits.length} {view === "Inline" ? "examples" : "selectors"} ·{" "}
                      {number(new Set(r.hits.map((h) => h.path)).size)}{" "}
                      {new Set(r.hits.map((h) => h.path)).size === 1 ? "file" : "files"}
                    </small>
                  </span>
                </summary>
                <pre>{r.value.split("; ").join(";\n")}</pre>
                {r.hits.map((hit, i) => (
                  <div key={i} className="health-ref">
                    <code>{hit.selector}</code>
                    <Source path={hit.path} line={hit.line} />
                  </div>
                ))}
              </details>
            )}
          />
        </>
      ) : (
        <>
          <p className="health-note">
            {view === "Rendered"
              ? images.compared
                ? number(images.compared) +
                  " stories have comparable captures. Screens matched in every measured scenario for one build and browser. Snapshot comparisons use accessible roles, names and states."
                : "No comparable captures yet. Capture at least two widths." +
                  (verifyCommand ? " Run " + verifyCommand : "")
              : "Same file, same story definition after removing comments and the display name. Distinct parameters and play functions remain distinct."}
          </p>
          <Rows
            rows={groups}
            identify={(g) => keyFor(g[0])}
            render={(g) => (
              <details>
                <summary>
                  <span>
                    {g[0].title} / {g[0].name}
                    <small>
                      {bookName[g[0].book]} · {g.filter((s) => s.play).length} with play functions
                      {view === "Rendered" && (
                        <>
                          {" · "}
                          {pictures.get(keyFor(g[0])) === "different"
                            ? "Accessible snapshots differ"
                            : pictures.get(keyFor(g[0])) === "same"
                              ? "Accessible snapshots match"
                              : "Accessible snapshots unavailable"}
                        </>
                      )}
                    </small>
                  </span>
                  <strong>{g.length} stories</strong>
                </summary>
                {g.map((story) => (
                  <StoryRef key={keyFor(story)} book={book} story={story} />
                ))}
              </details>
            )}
          />
        </>
      )}
    </>
  );
}
