import * as React from "react";
import {
  Breakdown,
  Button,
  Rows,
  StoryRef,
  matches,
  number,
  type Inspect,
  type HealthCheck,
} from "./components.tsx";
import type { ComparisonHealth } from "../health/comparison.ts";
import { selectSignals, unresolvedPairs } from "../health/signals.ts";

interface Props extends Pick<Inspect, "book" | "byId"> {
  report: ComparisonHealth;
  query: string;
}

export function journeyChecks(report?: ComparisonHealth): HealthCheck[] {
  if (report?.status === "Incomplete")
    return [
      {
        state: "review",
        title: "Finish comparing stories",
        explanation: "Some visits did not produce usable measurements for this build.",
        action: "Show how to compare",
        details: (
          <p>
            {report.command ? (
              <>
                Run <code>{report.command}</code> again.
              </>
            ) : (
              "Repeat the comparison with every selected story."
            )}{" "}
            Refresh the report when the run finishes.
          </p>
        ),
      },
    ];
  const count = report?.summary?.unresolved;
  if (!count) return [];
  return [
    {
      state: "review",
      title: count === 1 ? "Compare one story pair" : "Compare " + number(count) + " story pairs",
      explanation:
        "Repeated measurements couldn’t tell these stories apart. They may still behave differently.",
      action: "Show what to compare",
      details: (
        <p>
          Open All reports, then Reuse and Journeys. Before merging a pair, check keyboard behavior,
          submitted values and error handling in both stories.
        </p>
      ),
    },
  ];
}

export function Journeys({ report, book, byId, query }: Props) {
  const { summary, command } = report;
  const [selected, set] = React.useState(() => summary?.signals.map((_, i) => i) ?? []);
  if (!summary)
    return (
      <p>
        {report.status}.{" "}
        {command && (
          <>
            Run <code>{command}</code> and refresh the report.
          </>
        )}
      </p>
    );
  const { signals, repeats, stories, pairs, minimal, variable } = summary;
  const { distinguished, unresolved } = selectSignals(summary, selected);
  const story = (id: string) => byId.get(report.book + "/" + id);
  const visible = (id: string) => matches(query, [id, story(id)?.title, story(id)?.name].join(" "));
  const included = query ? new Set(summary.profiles.map((p) => p.id).filter(visible)) : undefined;
  const examples = [];
  const limit = 150;
  for (const pair of unresolvedPairs(summary, selected, included)) {
    examples.push(pair);
    if (examples.length > limit) break;
  }
  const varying = variable
    .flatMap((ids, i) => ids.map((id) => ({ id, i })))
    .filter((row) => visible(row.id));
  return (
    <>
      <h3>Which measurements tell these stories apart?</h3>
      <p>
        {number(stories)} stories · {repeats} runs each · {report.engine} · {report.theme} theme. A
        measurement counts only when it repeats on both stories and differs between them.
      </p>
      {!!report.retried && (
        <p className="health-note">Visits retried after a timeout · {number(report.retried)}</p>
      )}
      <div className="health-options" role="group" aria-label="Use these measurements">
        {signals.map((name, i) => (
          <Button
            key={name}
            kind="option"
            aria-pressed={selected.includes(i)}
            onClick={() =>
              set((current) =>
                current.includes(i) ? current.filter((n) => n !== i) : [...current, i],
              )
            }
          >
            {name}
          </Button>
        ))}
      </div>
      <p role="status">
        {pairs === 1 ? (
          <strong>
            {distinguished
              ? "These measurements distinguish the two stories."
              : "The two stories need a closer look."}
          </strong>
        ) : (
          <>
            <strong>
              {number(distinguished)} of {number(pairs)} pairs
            </strong>{" "}
            distinguishable.{" "}
            {unresolved > 0 && (
              <>
                {number(unresolved)} still {unresolved === 1 ? "needs" : "need"} review.
              </>
            )}
          </>
        )}
      </p>
      {pairs > 1 && (
        <Breakdown
          wide
          label="Distinguishable pairs"
          rows={[
            { label: "Selected", count: distinguished, total: pairs, text: number(distinguished) },
          ]}
        />
      )}
      {minimal.length > 0 && (
        <details className="health-methods">
          <summary>
            {number(minimal.length)} minimal {minimal.length === 1 ? "combination" : "combinations"}{" "}
            {minimal.length === 1 ? "covers" : "cover"} every pair
          </summary>
          <p>
            Removing any one measurement from a combination leaves at least one pair unresolved.
          </p>
          <Rows
            rows={minimal}
            identify={(indices) => indices.join("-")}
            render={(indices) => (
              <div className="health-line">
                <span>{indices.map((i) => signals[i]).join(" + ")}</span>
                <Button kind="more" onClick={() => set(indices)}>
                  Use this combination
                </Button>
              </div>
            )}
          />
        </details>
      )}
      {unresolved > 0 && (
        <>
          <h4>Compare behavior before merging stories</h4>
          <p>
            These pairs could still differ in keyboard behavior, submitted data or error handling.
            {examples.length > limit && (
              <> Showing the first {limit} pairs. Search for a story to narrow the list.</>
            )}
          </p>
          <Rows
            rows={examples.slice(0, limit)}
            identify={(g) => JSON.stringify(g.ids)}
            render={(group) => (
              <details>
                <summary>{group.ids.map((id) => story(id)?.name ?? id).join(" / ")}</summary>
                <p>
                  {group.indices.length
                    ? "Try " + group.indices.map((i) => signals[i]).join(" or ")
                    : "No recorded measurement reliably separates this pair."}
                </p>
                {group.ids.map((id) => {
                  const item = story(id);
                  return item ? (
                    <StoryRef key={id} story={item} book={book} />
                  ) : (
                    <code key={id}>{id}</code>
                  );
                })}
              </details>
            )}
          />
        </>
      )}
      {!variable.some((ids) => ids.length) ? (
        <p>All measurements repeated consistently.</p>
      ) : (
        <>
          <h4>Which captures changed between runs?</h4>
          <p>Check clocks, animations and fixture data before relying on these measurements.</p>
          <Rows
            rows={varying}
            identify={({ id, i }) => id + "/" + i}
            render={({ id, i }) => {
              const item = story(id);
              return (
                <div className="health-line">
                  {item ? <StoryRef story={item} book={book} /> : <code>{id}</code>}
                  <small>{signals[i]}</small>
                </div>
              );
            }}
          />
        </>
      )}
    </>
  );
}
