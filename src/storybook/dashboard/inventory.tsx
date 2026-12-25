import { Structure } from "./structure.tsx";
import * as React from "react";
import type { HealthReport as Health } from "../health/report.ts";
import type { Story } from "../health/inventory.ts";
import {
  type Inspect,
  Bar,
  Filter,
  Options,
  Rows,
  Source,
  StoryRef,
  groupBy,
  keyFor,
  matches,
  number,
  pct,
  shortFile,
  useSettings,
} from "./common.tsx";
export function LocalDistribution({ data }: { data: Health }) {
  const files = data.styles.files;
  const counts = [0, 1, 4, 10, 20].map((min, i, a) => ({
    label: ["0", "1–3", "4–9", "10–19", "20+"][i],
    count: files.filter((f) => f.custom.length >= min && f.custom.length < (a[i + 1] ?? Infinity))
      .length,
  }));
  return (
    <section>
      <h2>Local properties</h2>
      <p className="health-note">
        Custom properties per stylesheet, excluding shared tokens and recipe hooks.
      </p>
      <div className="health-bars">
        {counts.map((b) => (
          <div key={b.label}>
            <span>{b.label}</span>
            <Bar value={b.count} total={files.length} />
            <strong>{b.count}</strong>
          </div>
        ))}
      </div>
      <p className="health-note">
        {files.filter((f) => f.custom.length > 0).length} of {files.length} stylesheets define local
        properties.
      </p>
    </section>
  );
}
export function Coverage({ data }: { data: Health }) {
  const stories = data.inventory.stories;
  const played = stories.filter((s) => s.play);
  const { coverageGroup } = useSettings();
  const groups = groupBy(stories, coverageGroup ?? ((s) => s.title.split("/")[0]!));
  return (
    <section>
      <h2>Interaction coverage</h2>
      <p className="health-note">Stories with a play function, including inherited interactions.</p>
      <div className="health-bars health-wide-labels">
        {[...groups]
          .sort((a, b) => b[1].length - a[1].length)
          .map(([key, group]) => {
            const n = group.filter((s) => s.play).length;
            return (
              <div key={key}>
                <span>{key}</span>
                <Bar value={n} total={group.length} />
                <strong>
                  {n}/{group.length}
                </strong>
              </div>
            );
          })}
      </div>
      <p className="health-note">
        {number(played.filter((s) => s.assertion).length)} of {number(played.length)} play functions
        contain a direct check. See Stories for delegated checks and control wiring.
      </p>
    </section>
  );
}
export function PackageStyles({ data }: { data: Health }) {
  const { owner } = useSettings();
  const rows = data.styles.packages;
  return (
    <section className="health-packages">
      <h2>Consistency by package</h2>
      <p className="health-note">
        Share of CSS declarations that reference a token, contain a literal or recur in an identical
        block in another file. These can overlap. Local properties count once per file and name.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Package</th>
            <th scope="col">Tokens</th>
            <th scope="col">Literals</th>
            <th scope="col">Repeated</th>
            <th scope="col">Locals</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.owner}>
              <th scope="row">
                {owner(r.owner)} <small> · {number(r.declarations)} declarations</small>
              </th>
              <td>{pct(r.tokenReferences, r.declarations)}</td>
              <td>{pct(r.literals, r.declarations)}</td>
              <td>{pct(r.repeated, r.declarations)}</td>
              <td>{number(r.localProperties)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="health-note">
        Search a package name in Tokens or Reuse to see the source. Shared token definitions are
        excluded. Compare packages with similar responsibilities.
      </p>
    </section>
  );
}

export function LayoutRules({ report }: { report: NonNullable<Health["layout"]> }) {
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("All");
  const { findings, scope, files } = report;
  const violations = findings.filter((f) => f.severity === "violation").length;
  // Number the occurrences on each source line before filtering. A
  // declaration may have two dimensions with the same message.
  const keys = new Map<(typeof findings)[number], string>();
  for (const [location, entries] of groupBy(
    findings,
    (f) => f.file + ":" + f.line + ":" + f.rule,
  )) {
    entries.forEach((entry, i) => keys.set(entry, location + ":" + i));
  }
  const rows = findings.filter(
    (f) =>
      (view === "All" ||
        (view === "Violations" ? f.severity === "violation" : f.severity === "review")) &&
      matches(query, [f.rule, f.message, f.excerpt, f.file].join(" ")),
  );
  const groups = [...groupBy(rows, (f) => f.rule)].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );
  return (
    <section className="health-layout">
      <h2>Layout rules</h2>
      <p>
        {scope && scope + " · "}
        {number(files)} files · {number(violations)} violations ·{" "}
        {number(findings.length - violations)} for review
      </p>
      {findings.length > 0 && (
        <details>
          <summary>Explore layout findings</summary>
          <p className="health-note">
            Violations break a configured rule. Review items need context, such as a pointer
            position measured from the left edge.
          </p>
          <div className="health-controls">
            <Filter label="Filter by rule, property or file" query={query} set={set} />
            <Options choices={["All", "Violations", "Review"]} value={view} onChange={choose} />
          </div>
          <div className="health-rows">
            <p role="status" className="health-note">
              {number(rows.length)} of {number(findings.length)} findings
            </p>
            {groups.map(([rule, items]) => (
              <details key={rule}>
                <summary>
                  <code>{rule}</code>
                  <strong>{number(items.length)}</strong>
                </summary>
                {items.map((item) => (
                  <div className="health-ref" key={keys.get(item)}>
                    <span>
                      {item.severity === "violation" ? "Violation" : "Review"} · {item.message}
                    </span>
                    <Source path={item.file} line={item.line} />
                    <code>{item.excerpt}</code>
                  </div>
                ))}
              </details>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

export function Tokens({ data }: { data: Health }) {
  const { owner } = useSettings();
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("Local");
  const { tokens, files, literals, sharedProperties, recipeProperties } = data.styles;
  const local = files.filter(
    (f) =>
      f.custom.length &&
      matches(query, f.path + " " + f.custom.map((c) => c.name + " " + c.value).join(" ")),
  );
  return (
    <>
      <h2>Token use</h2>
      <p>
        {recipeProperties.length} recipe properties and {sharedProperties.length} other cross-file
        names are counted separately. A local property is counted once per file. Shadow roots can
        reuse a name independently.
      </p>
      <div className="health-controls">
        <Filter label="Filter by property, value or file" query={query} set={set} />
        <Options
          choices={["Local", "Shared", "Unobserved", "Literals"]}
          value={view}
          onChange={choose}
        />
      </div>
      {view === "Local" ? (
        <Rows
          rows={local}
          identify={(f) => f.path}
          render={(file) => (
            <details>
              <summary>
                <span>
                  {shortFile(file.path)}
                  <small>
                    {owner(file.owner)} · {number(file.declarations)} declarations · {file.literals}{" "}
                    with literals
                  </small>
                </span>
                <strong>{file.custom.length} local</strong>
              </summary>
              <Source path={file.path} />
              <p className="health-note">
                {number(file.direct)} reference tokens · {number(file.recipes)} use recipe
                properties · {number(file.overrides)} override shared tokens ·{" "}
                {number(file.repeated)} in repeated blocks
              </p>
              {file.custom.map((c) => (
                <div key={c.name} className="health-declaration">
                  <code>{c.name}</code>
                  <code>{c.value}</code>
                  <small>line {c.line}</small>
                </div>
              ))}
            </details>
          )}
        />
      ) : view === "Literals" ? (
        <>
          <p className="health-note">
            Fixed lengths, colors, durations and numeric font weights.{" "}
            {number(
              literals.filter((l) => l.candidates.length).reduce((n, l) => n + l.hits.length, 0),
            )}{" "}
            declarations match a configured token family. Check the role and theme overrides before
            replacing a value.
          </p>
          <Rows
            rows={literals.filter((l) =>
              matches(
                query,
                [l.kind, l.value, ...l.candidates, ...l.hits.map((h) => h.path)].join(" "),
              ),
            )}
            identify={(l) => l.value}
            render={(l) => (
              <details>
                <summary>
                  <span>
                    <code>{l.value}</code>
                    <small>
                      {l.kind}
                      {l.candidates.length > 0 &&
                        " · same base value as " + l.candidates.join(", ")}
                    </small>
                  </span>
                  <strong>× {l.hits.length}</strong>
                </summary>
                {l.hits.map((hit, i) => (
                  <Source key={i} path={hit.path} line={hit.line} />
                ))}
              </details>
            )}
          />
        </>
      ) : (
        <>
          <p className="health-note">
            {view === "Unobserved"
              ? "No use was found in component CSS or through another referenced token. Consumer code and dynamic values can still depend on these."
              : "Ranked by distinct consuming stylesheets. The first definition is shown. Themes and presets may override it."}
          </p>
          <Rows
            rows={tokens.filter(
              (t) =>
                (view !== "Unobserved" || !t.reachable) &&
                matches(query, t.name + " " + t.value + " " + t.path + " " + t.paths.join(" ")),
            )}
            identify={(t) => t.name}
            render={(t) => (
              <details>
                <summary>
                  <span>
                    <code>{t.name}</code>
                    <small>
                      {t.files === 0 && t.reachable
                        ? "Used through other tokens"
                        : number(t.uses) + " direct references"}
                    </small>
                  </span>
                  <strong>{number(t.files)} files</strong>
                </summary>
                <code>{t.value}</code>
                <Source path={t.path} line={t.line} />
                {t.paths.length > 0 && (
                  <details>
                    <summary>Direct consumers ({t.paths.length})</summary>
                    {t.paths.map((path) => (
                      <Source key={path} path={path} />
                    ))}
                  </details>
                )}
              </details>
            )}
          />
        </>
      )}
    </>
  );
}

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
      (g) => g.length > 1 && g.some((s) => matches(query, s.title + " " + s.name + " " + s.id)),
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
            "Source",
            "CSS",
            "Inline",
            ...(data.verification.structure.length ? ["Layout"] : []),
          ]}
          value={view}
          onChange={choose}
        />
      </div>
      {view === "Layout" ? (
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
                      {r.hits.every((h) => h.path === r.hits[0]!.path) ? "file" : "files"}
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
            identify={(g) => keyFor(g[0]!)}
            render={(g) => (
              <details>
                <summary>
                  <span>
                    {g[0]!.title} / {g[0]!.name}
                    <small>
                      {bookName[g[0]!.book]} · {g.filter((s) => s.play).length} with play functions
                      {view === "Rendered" && (
                        <>
                          {" · "}
                          {pictures.get(keyFor(g[0]!)) === "different"
                            ? "Accessible snapshots differ"
                            : pictures.get(keyFor(g[0]!)) === "same"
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

export function Stories({ data, book }: Inspect) {
  const { bookName, owner } = useSettings();
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("All");
  const all = data.inventory.stories;
  const filters: Record<string, (s: Story) => boolean> = {
    All: () => true,
    ...Object.fromEntries(
      Object.entries(bookName).map(([id, label]) => [label, (s: Story) => s.book === id]),
    ),
    "No play": (s) => !s.play,
    "No local check": (s) => s.play && !s.assertion,
    Controls: (s) => !!s.controls,
    "Review controls": (s) => s.controls?.render === "fixed",
  };
  const rows = all.filter(
    (s) =>
      filters[view]!(s) &&
      matches(
        query,
        [s.name, s.title, s.id, s.owner, s.path, ...(s.controls?.names ?? [])].join(" "),
      ),
  );
  const controlled = all.filter((s) => s.controls);
  const groups = [...groupBy(rows, (s) => s.path)].sort(
    (a, b) => b[1].filter((s) => !s.play).length - a[1].filter((s) => !s.play).length,
  );
  return (
    <>
      <h2>Story inventory</h2>
      <p>
        {number(controlled.length)} stories declare controls explicitly.{" "}
        {number(controlled.filter((s) => s.controls?.render === "fixed").length)} use a fixed render
        function. Review those controls in the browser. Decorators can also read arguments.
      </p>
      <div className="health-controls">
        <Filter label="Title, package, ID or control" query={query} set={set} />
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
                  {stories[0]!.title}
                  <small>
                    {owner(stories[0]!.owner)} · {shortFile(path)}
                  </small>
                </span>
                <strong>
                  {played}/{stories.length} play
                </strong>
              </summary>
              {stories.map((story) => (
                <div className="health-line" key={keyFor(story)}>
                  <StoryRef story={story} book={book} />
                  <small>
                    {story.play
                      ? story.assertion
                        ? "Direct check"
                        : "Play · no local check"
                      : "No play"}
                    {story.controls && (
                      <span className="health-path">
                        {story.controls.render === "fixed" ? "Review controls" : "Controls"} ·{" "}
                        {story.controls.names.join(", ")}
                      </span>
                    )}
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
