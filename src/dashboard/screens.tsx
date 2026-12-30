import * as React from "react";
import { screenResults } from "../health/screens.ts";
import { type HealthCheck, type Inspect, Rows, StoryRef, matches, number } from "./components.tsx";

type Steps = ReturnType<typeof screenResults>;
const labels = {
  error: "Error",
  fail: "Failed",
  advisory: "Advisory",
  unknown: "Needs evidence",
  pass: "Passed",
  not_applicable: "Excluded",
};
const order = { error: 0, fail: 1, unknown: 2, advisory: 3, pass: 4, not_applicable: 5 };
const indicator = (step: Steps[number]) => (step.advisory ? "advisory" : step.outcome);

export function screenGaps(props: Inspect): HealthCheck[] {
  const gaps = screenResults(props.data).filter((step) => step.outcome === "unknown");
  if (!gaps.length) return [];
  return [
    {
      state: "review",
      title:
        gaps.length === 1
          ? "Verify one screen step"
          : "Verify " + number(gaps.length) + " screen steps",
      explanation:
        "Some steps have incomplete evidence for this build. Replay the affected stories and check the named interactions.",
      action: "Show missing evidence",
      details: <ScreenRows {...props} steps={gaps} query="" />,
    },
  ];
}

export function ScreenSummary({ steps }: { steps: Steps }) {
  if (!steps.length) return null;
  const groups = Object.groupBy(steps, indicator);
  let start = 0;
  const segments = (["pass", "advisory", "fail", "unknown", "error", "not_applicable"] as const)
    .filter((key) => groups[key])
    .map((key) => {
      const count = groups[key]!.length;
      const segment = { key, count, start };
      start += count;
      return segment;
    });
  return (
    <section>
      <h2>Screen steps</h2>
      <div className="health-step-chart" role="group" aria-label="Screen steps by result">
        <div className="health-step-ring" aria-hidden="true">
          <svg viewBox="0 0 100 100" width="104" height="104">
            {segments.map(({ key, count, start }) => (
              <circle
                key={key}
                data-screen-result={key}
                cx="50"
                cy="50"
                r="44"
                fill="none"
                stroke="currentColor"
                strokeWidth="10"
                transform="rotate(-90 50 50)"
                pathLength={steps.length}
                strokeDasharray={count + " " + steps.length}
                strokeDashoffset={-start}
              />
            ))}
          </svg>
          <span>
            <strong>
              {number(groups.pass?.length ?? 0)}/{number(steps.length)}
            </strong>{" "}
            passed
          </span>
        </div>
        <dl>
          {segments.map(({ key, count }) => (
            <div key={key}>
              <dt>
                <span aria-hidden="true" data-screen-result={key} />
                {labels[key]}
              </dt>
              <dd>{number(count)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="health-note">
        Each step counts once per story. A pass covers every viewport and theme scanned in this
        build.{groups.advisory && " Advisory findings do not block CI."}
      </p>
    </section>
  );
}

function Results({ results }: { results: Steps[number]["results"] }) {
  if (!results.length) return <p>Run this story against the current build.</p>;
  const groups = Map.groupBy(results, ({ outcome, issue, theme, browser, render }) =>
    JSON.stringify([
      outcome,
      issue?.summary,
      issue?.reason,
      issue?.severity,
      theme,
      browser,
      render,
    ]),
  );
  return [...groups].map(([key, rows]) => {
    const { outcome, issue, theme, browser, render } = rows[0]!;
    return (
      <div key={key}>
        <p className="health-note">
          {outcome === "fail" && issue?.severity === "warn" ? labels.advisory : labels[outcome]} ·{" "}
          {rows.map((row) => row.width + " × " + row.height).join(" / ")} · {theme}
          {browser && " · " + browser}
        </p>
        {render && (
          <p>
            <strong>
              {number(render.commits)} {render.commits === 1 ? "commit" : "commits"}
            </strong>{" "}
            in the tracked region · limit {number(render.limit)} · {number(render.controlCommits)}{" "}
            {render.controlCommits === 1 ? "update" : "updates"} in the control
          </p>
        )}
        {issue && (
          <p>
            {issue.summary} {issue.reason ?? issue.remedy}
          </p>
        )}
        {!issue && outcome === "unknown" && <p>Run play and record this step.</p>}
      </div>
    );
  });
}

export function ScreenRows({
  steps,
  query,
  byId,
  book,
}: Inspect & { steps: Steps; query: string }) {
  const storyFor = (step: Steps[number]) => byId.get(step.book + "/" + step.id);
  const rows = steps
    .filter((step) => {
      const story = storyFor(step);
      return matches(
        query,
        [
          step.id,
          step.book,
          step.name,
          step.rule,
          story?.title,
          story?.name,
          labels[indicator(step)],
        ].join(" "),
      );
    })
    .sort((a, b) => order[indicator(a)] - order[indicator(b)]);
  return (
    <Rows
      rows={rows}
      identify={(step) => step.key}
      render={(step) => {
        const story = storyFor(step);
        return (
          <details>
            <summary>
              <span>
                {step.name}
                <small>
                  {story ? story.title + " / " + story.name : step.id} · {step.rule}
                </small>
              </span>
              <strong data-screen-result={indicator(step)}>{labels[indicator(step)]}</strong>
            </summary>
            <Results results={step.results} />
            {story ? (
              <StoryRef story={story} book={book} />
            ) : (
              <p>
                Check the story ID{" "}
                <code>
                  {step.book}/{step.id}
                </code>{" "}
                in the inventory.
              </p>
            )}
          </details>
        );
      }}
    />
  );
}
