import * as React from "react";
import {
  type CheckView,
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
import { Keyboard } from "./keyboard.tsx";
import { Accessibility } from "./accessibility.tsx";
import { Calibration } from "./calibration.tsx";
import { screenResults } from "../health/screens.ts";
import { ScreenRows, ScreenSummary } from "./screens.tsx";
import { Markup } from "./markup.tsx";

export function Verification(props: Inspect) {
  const { data, book, byId } = props;
  const { counterexample } = useSettings();
  const { checks } = React.useContext(Extensions);
  const [query, set] = React.useState("");
  const steps = screenResults(data);
  const [selected, choose] = React.useState(steps.length ? "Screen steps" : "Failures");
  const issues = (accept: (issue: Issue) => boolean): CheckView => ({
    filter: "Filter by rule, story or owner",
    render: (query) => <Incidents {...props} query={query} accept={accept} />,
  });
  const failures = issues((issue) => issue.status === "fail" && !counterexample(issue));
  const views = new Map<string, CheckView>([
    ["Failures", failures],
    [
      "Accessibility",
      {
        filter: "Filter by context, check or story",
        render: (query) => <Accessibility {...props} query={query} />,
      },
    ],
    ["Unknown", issues((issue) => issue.status === "unknown")],
    ["Errors", issues((issue) => issue.status === "error")],
    [
      "Rules",
      {
        filter: "Filter by rule or method",
        render: (query) => <Rules data={data} query={query} />,
      },
    ],
  ]);
  if (steps.length)
    views.set("Screen steps", {
      filter: "Filter by step, story, rule or result",
      render: (query) => <ScreenRows {...props} steps={steps} query={query} />,
    });
  if (data.keyboard?.length)
    views.set("Keyboard", {
      filter: "Filter by component, story or keyboard result",
      render: (query) => <Keyboard {...props} query={query} />,
    });
  if (data.behavior.suites.length)
    views.set("Browsers", {
      filter: "Filter by browser, suite, story or check",
      render: (query) => <BrowserChecks {...props} query={query} />,
    });
  const calibration = data.calibration;
  if (calibration)
    views.set("Calibration", {
      filter: "Filter by change, story, browser or result",
      render: (query) => <Calibration {...props} report={calibration} query={query} />,
    });
  for (const [name, view] of Object.entries(checks ?? {})) views.set(name, view);
  const { markup } = data;
  if (markup !== undefined)
    views.set("Markup", {
      filter: "Filter by file, story or reason",
      render: (query) => <Markup report={markup} book={book} byId={byId} query={query} />,
    });
  if (data.verification.samples.some((s) => s.issues.some(counterexample)))
    views.set("Counterexamples", issues(counterexample));

  // A refreshed report can lose optional views. Keep the selected control
  // and visible results in sync without discarding the current search.
  const current = views.get(selected) ?? failures;
  return (
    <>
      <div className="health-grid">
        <ScreenSummary steps={steps} />
        <Scans data={data} />
        <Platform data={data} />
      </div>
      <h2>Find a check</h2>
      <p>
        Open a finding to see what happened and which story to try. Unknown means a check couldn’t
        decide. Errors mean it couldn’t finish.
      </p>
      <div className="health-controls">
        <Filter label={current.filter} query={query} set={set} />
        <Options
          choices={[...views.keys()]}
          value={views.has(selected) ? selected : "Failures"}
          onChange={choose}
        />
      </div>
      {current.render(query)}
    </>
  );
}

function Rules({ data, query }: { data: Inspect["data"]; query: string }) {
  const { bookName } = useSettings();
  const samples = data.verification.samples;
  const rules = [
    ...groupBy(
      samples.flatMap((s) => s.summary.rules.map((r) => ({ r, s }))),
      ({ r }) => r.ruleId + " · " + r.method,
    ),
  ];
  return (
    <>
      <p>
        Counts are per story and scenario. Each rule has its own eligible population. The same story
        can have more than one outcome.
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
                <p key={[s.kind, s.theme, s.width, s.height, s.browser, s.capturedAt].join("/")}>
                  {bookName[s.kind]} {s.width} · {r.targets} targeted · {r.excluded} excluded ·{" "}
                  {r.passed} passed · {r.failed} failed · {r.unknown} unknown · {r.errors} errors
                </p>
              ))}
            </details>
          );
        }}
      />
    </>
  );
}

function Incidents({
  data,
  book,
  byId,
  query,
  accept,
}: Inspect & {
  query: string;
  accept: (issue: Issue) => boolean;
}) {
  const { counterexample } = useSettings();
  const incidents = data.verification.samples.flatMap((s) => s.issues.map((i) => ({ i, s })));
  const filtered = incidents.filter(
    ({ i, s }) =>
      accept(i) &&
      matches(
        query,
        [i.id, i.rule, i.summary, i.check, i.method, i.owner, s.kind, s.theme, i.reason].join(" "),
      ),
  );
  const groups = [
    ...groupBy(filtered, ({ i, s }) => [s.kind, i.status, i.rule, i.check, i.id].join("/")),
  ];
  return (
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
              {[...new Set(items.map((item) => item.i.reason).filter(Boolean))].map((reason, n) => (
                <p key={n}>{reason}</p>
              ))}
              {i.remedy && <p>{i.remedy}</p>}
              {story ? <StoryRef story={story} book={book} /> : <code>{key}</code>}
            </details>
          );
        }}
      />
    </>
  );
}
