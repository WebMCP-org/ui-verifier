import * as React from "react";
import { isCount, isRecord, isStringList } from "../../json.ts";
import { checkId } from "../../policy/exceptions.ts";
import { ruleDefinition, type Report, type Verdict } from "../../policy/report.ts";

function firstConflict(item: Verdict) {
  if (item.ruleId !== "RC01") return;
  const changed = item.witness?.changed;
  const conflicts = item.witness?.conflicts;
  const first: unknown = Array.isArray(conflicts) ? conflicts[0] : undefined;
  if (
    !isStringList(changed) ||
    !isRecord(first) ||
    typeof first.use !== "string" ||
    !isCount(first.line) ||
    !isCount(first.column)
  )
    return;
  return { changed, use: first.use, line: first.line, column: first.column };
}

export function Detail({ item, run }: { item: Verdict; run: Report }) {
  const rule = ruleDefinition(run.policy, item.ruleId);
  const { outcome, source } = item;
  const mismatch = firstConflict(item);
  const action = item.ruleId === "ST08" && item.observed && item.expected;
  return (
    <details data-outcome={outcome} data-rule={item.ruleId}>
      <summary>
        <strong>{outcome === "not_applicable" ? "N/A" : outcome.toUpperCase()}</strong>
        <code>{checkId(item.ruleId, item.witness)}</code> ·{" "}
        {item.screenStep && <b>{item.subject} · </b>}
        {mismatch ? (
          <>
            Reuse can keep the previous <mark>{mismatch.changed.join(", ")}</mark> in{" "}
            <code>{mismatch.use}</code> at {mismatch.line}:{mismatch.column}.
          </>
        ) : action ? (
          <>
            Expected <code>{item.expected}</code>, observed <strong>{item.observed}</strong> ·{" "}
            {item.summary}
          </>
        ) : (
          item.summary
        )}
      </summary>
      <dl>
        <dt>Claim</dt>
        <dd>{rule.claim}</dd>
        <dt>Evidence</dt>
        <dd>
          {item.method} · {item.scope} · {item.severity} · v{item.ruleVersion}
          {item.contract && " · " + item.contract.id + "@" + item.contract.version}
          {item.exception &&
            (outcome === "fail" || outcome === "unknown") &&
            " · " + item.exception.ruleId + " exception until " + item.exception.expires}
        </dd>
        <dt>Target</dt>
        <dd>
          <code>
            {item.subject}
            {source && ":" + source.line + ":" + source.column}
          </code>
        </dd>
        {item.expected && (
          <>
            <dt>Expected</dt>
            <dd>{item.expected}</dd>
          </>
        )}
        {item.observed && (
          <>
            <dt>Observed</dt>
            <dd>{item.observed}</dd>
          </>
        )}
        {item.reason && (
          <>
            <dt>Reason</dt>
            <dd>{item.reason}</dd>
          </>
        )}
        {item.steps && (
          <>
            <dt>Replay</dt>
            <dd>{item.steps.join(" → ")}</dd>
          </>
        )}
        {item.coverage && (
          <>
            <dt>Coverage</dt>
            <dd>
              {Object.entries(item.coverage)
                .map(([k, v]) => k + " " + v)
                .join(" · ")}
            </dd>
          </>
        )}
        {item.witness && (
          <>
            <dt>Witness</dt>
            <dd>
              <code>{JSON.stringify(item.witness)}</code>
            </dd>
          </>
        )}
        {item.assumptions && (
          <>
            <dt>Assumes</dt>
            <dd>{item.assumptions.join(" ")}</dd>
          </>
        )}
        {outcome === "fail" && (
          <>
            <dt>Fix</dt>
            <dd>
              {rule.owner} · {rule.remedy}
            </dd>
          </>
        )}
      </dl>
    </details>
  );
}
