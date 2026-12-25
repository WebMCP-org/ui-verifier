import * as React from "react";
import {
  type Inspect,
  groupBy,
  keyFor,
  matches,
  number,
  Rows,
  shortFile,
  Source,
  StoryRef,
} from "./components.tsx";

type MarkupReport = NonNullable<Inspect["data"]["markup"]>;

function Coverage({ report }: { report: MarkupReport | null }) {
  if (!report) return <p>Markup checks are waiting for the element definitions.</p>;
  const { complete, partial, skipped } = report.coverage;
  const total = complete + partial + skipped;
  return (
    <p>
      {number(total)} {total === 1 ? "example" : "examples"} · {number(complete)} fully checked ·{" "}
      {number(partial)} partially checked · {number(skipped)} skipped ·{" "}
      {number(report.findings.length)} {report.findings.length === 1 ? "finding" : "findings"}
    </p>
  );
}

export function MarkupSummary({ report }: { report: MarkupReport | null }) {
  return (
    <section>
      <h2>HTML coverage</h2>
      <Coverage report={report} />
      {report && (
        <p className="health-note">
          Open Markup under Test results for source locations and links to stories.
        </p>
      )}
    </section>
  );
}

export function Markup({
  report,
  book,
  byId,
  query,
}: Pick<Inspect, "book" | "byId"> & { report: MarkupReport | null; query: string }) {
  if (!report) return <Coverage report={report} />;
  const entries = [
    ...report.findings.map(({ subject, source, summary, story }) => ({
      subject,
      line: source.line,
      reason: summary,
      story,
      status: "Failure",
    })),
    ...report.unknown.map((entry) => ({ ...entry, status: "Unknown" })),
  ];
  const linked = report.unknown.filter(({ story }) => story && byId.has(keyFor(story))).length;
  const locations = groupBy(entries, (entry) => entry.subject + ":" + entry.line);
  // Group before filtering so searching for one observation also shows
  // failures at that location, with the failure first.
  const groups = [...locations].filter(
    ([location, items]) =>
      matches(query, location) ||
      items.some(({ reason, status, story }) =>
        matches(query, [status, reason, story && keyFor(story)].join(" ")),
      ),
  );
  return (
    <>
      <h3>HTML examples</h3>
      <Coverage report={report} />
      <p className="health-note">
        {report.unknown.length > 0 && (
          <>
            {number(linked)} of {number(report.unknown.length)} incomplete observations linked to
            stories. One example can have several observations.{" "}
          </>
        )}
        Static checks cover literal markup. Check dynamic behavior in the rendered story.
      </p>
      <Rows
        rows={groups}
        identify={([location]) => location}
        render={([, items]) => {
          const [first] = items;
          const story = first.story && byId.get(keyFor(first.story));
          return (
            <details>
              <summary>
                <span>
                  {shortFile(first.subject)} · line {first.line}
                  <small>{first.reason}</small>
                </span>
                <strong>{first.status}</strong>
              </summary>
              <Source path={first.subject} line={first.line} />
              {[...new Set(items.map((row) => row.reason))].slice(1).map((reason) => (
                <p key={reason}>{reason}</p>
              ))}
              {story ? (
                <StoryRef story={story} book={book} />
              ) : (
                <p className="health-note">No single story owns this location.</p>
              )}
            </details>
          );
        }}
      />
    </>
  );
}
