import * as React from "react";
import {
  Breakdown,
  Options,
  Rows,
  StoryRef,
  matches,
  number,
  type HealthCheck,
  type Inspect,
} from "./components.tsx";
import type { CalibrationHealth, CalibrationRow } from "../health/calibration.ts";

const names = {
  allowed: "Allowed",
  caught: "Caught",
  masked: "Both caught",
  missed: "Missed",
  "false-alarm": "False alarm",
  "wrong-reason": "Wrong reason",
  "repair-failed": "Repair failed",
  "order-dependent": "Order matters",
  inconclusive: "Inconclusive",
};
const kinds = {
  valid: "Valid example",
  defect: "Planted defect",
  mixed: "Defect with a valid change",
  shared: "Same cause",
  competing: "Two causes for one check",
  distinct: "Independent defects",
};

function issue({ results }: CalibrationRow) {
  return results.find((r) => !["caught", "allowed", "masked"].includes(r.verdict));
}

export function calibrationChecks(props: Inspect): HealthCheck[] {
  const report = props.data.calibration;
  if (report?.status === "Complete") {
    const cases = report.controls.length + report.pairs.length;
    return [
      {
        state: "passed",
        title: "The verifier recognized all " + number(cases) + " calibration cases",
        details: (
          <p>
            Every valid example passed and each planted defect produced the expected result. Open
            All reports, then Test results and Calibration to inspect individual changes.
          </p>
        ),
      },
    ];
  }
  if (!report || (report.status !== "Failed" && report.status !== "Incomplete")) return [];
  const failed = report.status === "Failed";
  return [
    {
      state: failed ? "failed" : "review",
      title: failed ? "Review the verifier’s mistakes" : "Finish calibrating the verifier",
      explanation:
        "Check which intentional changes were missed or flagged incorrectly before relying on the result.",
      action: "Review calibration",
      details: <Calibration {...props} report={report} query="" />,
    },
  ];
}

function Totals({ items, paired }: { items: CalibrationRow[]; paired: boolean }) {
  const browsers = items[0]?.results ?? [];
  if (!browsers.length) return null;
  const groups = [
    {
      title: paired ? "Broken pairs caught" : "Planted defects caught for the right reason",
      rows: items.filter((item) => item.kind !== "valid"),
    },
    { title: "Valid examples allowed", rows: items.filter((item) => item.kind === "valid") },
  ];
  return (
    <div className="health-grid">
      {groups.map(
        ({ title, rows }) =>
          rows.length > 0 && (
            <section key={title}>
              <h4>{title}</h4>
              <Breakdown
                label={title}
                wide
                rows={browsers.map(({ browser }, i) => {
                  const count = rows.filter((row) => {
                    const result = row.results[i];
                    return result && ["allowed", "caught", "masked"].includes(result.verdict);
                  }).length;
                  return {
                    label: browser,
                    count,
                    total: rows.length,
                    text: number(count) + " / " + number(rows.length),
                  };
                })}
              />
            </section>
          ),
      )}
    </div>
  );
}

export function Calibration({
  report,
  book,
  byId,
  query,
}: Inspect & { report: CalibrationHealth; query: string }) {
  const { controls, pairs, status, excluded, command } = report;
  const [selected, set] = React.useState(() =>
    pairs.some(issue) && !controls.some(issue) ? "Paired changes" : "Single changes",
  );
  const paired = !!pairs.length && selected === "Paired changes";
  const items = paired ? pairs : controls;
  const rows = items
    .filter((row) =>
      matches(
        query,
        [
          row.id,
          row.label,
          row.surface,
          row.storyId,
          row.expected,
          kinds[row.kind],
          ...row.results.flatMap((result) => [
            result.browser,
            names[result.verdict],
            result.detail,
          ]),
        ].join(" "),
      ),
    )
    .sort((a, b) => Number(!!issue(b)) - Number(!!issue(a)));
  const competing = pairs.filter((p) => p.kind === "competing");
  const replayed = competing.filter(
    (p) => p.results.length && p.results.every((r) => r.verdict === "masked"),
  ).length;
  return (
    <>
      <h3>Can these checks catch mistakes?</h3>
      {pairs.length > 0 && (
        <Options choices={["Single changes", "Paired changes"]} value={selected} onChange={set} />
      )}
      {paired ? (
        <>
          <p>
            We applied two separate changes to one story. A check can report only one cause at a
            time.
          </p>
          {competing.length > 0 && (
            <p>
              <strong>
                {number(replayed)} / {number(competing.length)}
              </strong>{" "}
              competing pairs exposed the second defect after we fixed the first in every measured
              browser. Each replay also checks the reverse edit order and the original story.
            </p>
          )}
          {excluded.overlap + excluded.structural > 0 && (
            <p className="health-note">
              Skipped {number(excluded.overlap)} pairs that write to the same target and{" "}
              {number(excluded.structural)} with structural edits.
            </p>
          )}
        </>
      ) : (
        <p>
          We change one story in a fresh browser page. A defect counts only when the checks name
          every expected problem and no others. Valid changes should pass.
        </p>
      )}
      {status !== "Complete" && (
        <p className="health-note">
          {status}.{" "}
          {command && (
            <>
              Run <code>{command}</code> and refresh the report.
            </>
          )}
        </p>
      )}
      <Totals items={items} paired={paired} />
      <Rows
        rows={rows}
        identify={(row) => row.id}
        render={(row) => {
          const story = byId.get(row.book + "/" + row.storyId);
          const result = issue(row) ?? row.results[0];
          return (
            <details>
              <summary>
                <span>
                  {row.label}
                  <small>
                    {row.surface} · {kinds[row.kind]}
                  </small>
                </span>
                {result && <strong>{names[result.verdict]}</strong>}
              </summary>
              <p>Expected · {row.expected}</p>
              {row.results.map(({ browser, verdict, detail }) => (
                <p key={browser}>
                  {browser} · {names[verdict]} · {detail}
                </p>
              ))}
              {story && <StoryRef story={story} book={book} />}
            </details>
          );
        }}
      />
    </>
  );
}
