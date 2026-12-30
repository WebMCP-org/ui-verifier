import * as React from "react";
import { expiryWarnings } from "../../policy/exceptions.ts";
import { categories } from "../../policy/shape.ts";
import { ruleDefinition, type Report, type Verdict } from "../../policy/report.ts";
import { Detail } from "./detail.tsx";

const order = { error: 0, fail: 1, unknown: 2, pass: 3, not_applicable: 4 };
const severity = (item: Verdict) => order[item.outcome];

export function Results({ run }: { run: Report }) {
  const groups = Object.groupBy(
    run.findings.filter((f) => f.outcome !== "not_applicable"),
    (f) => ruleDefinition(run.policy, f.ruleId).category,
  );
  const { width, height, theme } = run.environment;
  const byOutcome = Object.groupBy(run.findings, (item) => item.outcome);
  const inactive = byOutcome.not_applicable ?? [];
  const count = (outcome: Verdict["outcome"]) => byOutcome[outcome]?.length ?? 0;
  return (
    <>
      <div className="verification-meta">
        <b>
          {[
            count("error") && count("error") + " errors",
            count("fail") && count("fail") + " failed",
            count("pass") + " passed",
            count("unknown") && count("unknown") + " unknown",
          ]
            .filter(Boolean)
            .join(" · ")}
        </b>
        <span>
          {run.policy.layers.at(-1)} · {width} × {height} · {theme} · {run.environment.stage} · run{" "}
          <code>{run.runId.slice(0, 8)}</code>
        </span>
      </div>
      {expiryWarnings(run.policy, run.storyId).map((message) => (
        <p key={message}>{message}</p>
      ))}
      {categories
        .flatMap((group) => {
          const items = groups[group];
          return items?.length
            ? [{ group, items, priority: Math.min(...items.map(severity)) }]
            : [];
        })
        .sort((a, b) => a.priority - b.priority)
        .map(({ group, items }) => (
          <section key={group}>
            <h3>{group}</h3>
            {items
              .toSorted((a, b) => severity(a) - severity(b))
              .map((item, i) => (
                <Detail key={item.ruleId + i} item={item} run={run} />
              ))}
          </section>
        ))}
      {!!inactive.length && (
        <details>
          <summary>Not applicable ({inactive.length})</summary>
          {inactive.map((item, i) => (
            <Detail key={item.ruleId + i} item={item} run={run} />
          ))}
        </details>
      )}
      <details>
        <summary>Effective policy</summary>
        <pre>{JSON.stringify(run.policy, null, 2)}</pre>
      </details>
    </>
  );
}
