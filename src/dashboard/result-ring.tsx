import * as React from "react";
import { number } from "./components.tsx";

export const labels = {
  error: "Error",
  fail: "Failed",
  advisory: "Advisory",
  unknown: "Needs evidence",
  pass: "Passed",
  not_applicable: "Excluded",
};

type Result = keyof typeof labels;

/** The legend carries the exact counts. Keep the numerator readable on a
 * large catalog without rounding a single missed check up to 100%. */
export function ResultRing({
  label,
  counts,
}: {
  label: string;
  counts: Partial<Record<Result, number>>;
}) {
  const passed = counts.pass ?? 0;
  let total = 0;
  const segments = (["pass", "advisory", "fail", "unknown", "error", "not_applicable"] as const)
    .filter((key) => counts[key])
    .map((key) => {
      const count = counts[key]!;
      const segment = { key, count, start: total };
      total += count;
      return segment;
    });
  if (!total) return null;
  return (
    <div className="health-step-chart" role="group" aria-label={label}>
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
              pathLength={total}
              strokeDasharray={count + " " + total}
              strokeDashoffset={-start}
            />
          ))}
        </svg>
        <span>
          <strong>
            {number(passed)}
            {total < 100 && "/" + number(total)}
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
  );
}
