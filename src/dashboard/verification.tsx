import * as React from "react";
import {
  type Inspect,
  Extensions,
  Filter,
  Options,
  Rows,
  StoryRef,
  groupBy,
  matches,
  number,
  useSettings,
} from "./components.tsx";
import type { Issue } from "../health/scorecard.ts";
import { Scans, Platform, BrowserChecks } from "./platform.tsx";
import { Accessibility } from "./accessibility.tsx";
export function Verification({ data, book, byId }: Inspect) {
  const { bookName, counterexample } = useSettings();
  const { checks = {} } = React.useContext(Extensions);
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("Failures");
  const samples = data.verification.samples;
  const extra = Object.hasOwn(checks, view) ? checks[view] : undefined;
  const incidents = samples.flatMap((s) => s.issues.map((i) => ({ i, s })));
  const criteria = (issue: Issue) => {
    if (view === "Counterexamples") return counterexample(issue);
    if (view === "Errors") return issue.status === "error";
    if (view === "Unknown") return issue.status === "unknown";
    if (view === "Failures") return issue.status === "fail" && !counterexample(issue);
    return true;
  };
  const filtered = incidents.filter(
    ({ i, s }) =>
      criteria(i) &&
      matches(
        query,
        [i.id, i.rule, i.summary, i.check, i.method, i.owner, s.kind, s.theme, i.reason].join(" "),
      ),
  );
  const groups = [
    ...groupBy(filtered, ({ i, s }) => [s.kind, i.status, i.rule, i.check, i.id].join("/")),
  ];
  const rules = [
    ...groupBy(
      samples.flatMap((s) => s.summary.rules.map((r) => ({ r, s }))),
      ({ r }) => r.ruleId + " · " + r.method,
    ),
  ];
  return (
    <>
      <div className="health-grid">
        <Scans data={data} />
        <Platform data={data} />
      </div>
      <h2>Verification details</h2>
      <div className="health-controls">
        <Filter
          label={
            view === "Accessibility"
              ? "Filter by context, check or story"
              : view === "Browsers"
                ? "Filter by browser, suite, story or check"
                : (extra?.filter ?? "Filter by rule, story or owner")
          }
          query={query}
          set={set}
        />
        <Options
          choices={[
            "Failures",
            "Accessibility",
            "Unknown",
            "Errors",
            "Rules",
            ...(data.behavior.suites.length ? ["Browsers"] : []),
            ...Object.keys(checks),
            ...(incidents.some(({ i }) => counterexample(i)) ? ["Counterexamples"] : []),
          ]}
          value={view}
          onChange={choose}
        />
      </div>
      {view === "Accessibility" ? (
        <Accessibility {...{ data, book, byId, query }} />
      ) : view === "Browsers" ? (
        <BrowserChecks {...{ data, book, byId, query }} />
      ) : extra ? (
        extra.render(query)
      ) : view === "Rules" ? (
        <>
          <p>
            Counts are per story and scenario. Each rule has its own eligible population. The same
            story can have more than one outcome.
          </p>
          <Rows
            rows={rules.filter(([label]) => matches(query, label))}
            identify={(g) => g[0]}
            render={([label, rows]) => {
              const checked = rows.reduce((n, { r }) => n + r.checked, 0);
              const eligible = rows.reduce((n, { r }) => n + r.eligible, 0);
              return (
                <details>
                  <summary>
                    <span>{label}</span>
                    <strong>
                      {number(checked)}/{number(eligible)} checked
                    </strong>
                  </summary>
                  {rows.map(({ s, r }) => (
                    <p
                      key={[s.kind, s.theme, s.width, s.height, s.browser, s.capturedAt].join("/")}
                    >
                      {bookName[s.kind]} {s.width} · {r.targets} targeted · {r.excluded} excluded ·{" "}
                      {r.passed} passed · {r.failed} failed · {r.unknown} unknown · {r.errors}{" "}
                      errors
                    </p>
                  ))}
                </details>
              );
            }}
          />
        </>
      ) : (
        <>
          <p className="health-note">
            {number(filtered.length)} observations, grouped by story and check. Experimental results
            need review.
          </p>
          <Rows
            rows={groups}
            identify={(g) => g[0]}
            render={([key, items]) => {
              const { s, i } = items[0];
              const story = byId.get(s.kind + "/" + i.id);
              return (
                <details>
                  <summary>
                    <span>
                      {i.check ?? i.rule} · {story ? story.title + " / " + story.name : i.id}
                      <small>
                        {counterexample(i)
                          ? "Known counterexample · "
                          : i.experimental
                            ? "Experimental · "
                            : ""}
                        {i.summary}
                      </small>
                    </span>
                    <strong>{[...new Set(items.map((x) => x.s.width))].join(" / ")} px</strong>
                  </summary>
                  <p>
                    {i.rule} · {i.method} · {i.severity} · Owner {i.owner}
                  </p>
                  {[...new Set(items.map((item) => item.i.reason).filter(Boolean))].map(
                    (reason, n) => (
                      <p key={n}>{reason}</p>
                    ),
                  )}
                  {i.remedy && <p>{i.remedy}</p>}
                  {story ? <StoryRef story={story} book={book} /> : <code>{key}</code>}
                </details>
              );
            }}
          />
        </>
      )}
    </>
  );
}
