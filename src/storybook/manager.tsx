import * as React from "react";
import { addons, types, useStorybookState } from "storybook/manager-api";
import { AddonPanel, Button } from "storybook/internal/components";
import {
  FORCE_REMOUNT,
  UPDATE_STORY_ARGS,
  UPDATE_GLOBALS,
  STORY_ERRORED,
  STORY_THREW_EXCEPTION,
} from "storybook/internal/core-events";
import { styled } from "storybook/theming/emotion";
import {
  diagnostic,
  ruleDefinition,
  sameRun,
  type Report,
  type Identity,
  type Verdict,
} from "../policy/report.ts";
import { events, type Ready } from "./channel.ts";

const { useEffect, useRef, useState } = React;
const PanelBody = styled.section(({ theme }) => ({
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
  fontSize: 13,
  lineHeight: 1.5,
  padding: "12px 16px 24px",
  overflowWrap: "anywhere",
  "& header, & nav": { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 },
  "& header": { justifyContent: "space-between" },
  "& h3": { fontSize: 13, fontWeight: 700, margin: "10px 0 3px" },
  "& .verification-meta": { display: "flex", flexWrap: "wrap", gap: "4px 14px", marginBlockEnd: 6 },
  "& .verification-meta > span": { color: theme.color.mediumdark },
  "& mark": {
    background: "transparent",
    color: "inherit",
    fontWeight: 700,
    textDecoration: "underline",
    textUnderlineOffset: 3,
  },
  "& section": { marginBottom: 6 },
  "& details": { borderTop: "1px solid " + theme.appBorderColor },
  "& summary": { padding: "8px 4px", cursor: "pointer" },
  "& summary:hover": { background: theme.background.hoverable },
  "& summary:focus-visible": { outline: "2px solid currentColor", outlineOffset: 1 },
  "& summary strong": { marginRight: 8 },
  "& [data-outcome=fail] strong, & [data-outcome=error] strong": {
    color: theme.color.negativeText,
  },
  "& [data-outcome=pass] strong": { color: theme.color.positiveText },
  "& dl": {
    display: "grid",
    gridTemplateColumns: "minmax(60px, 90px) minmax(0,1fr)",
    gap: "4px 12px",
    margin: "0 0 10px 16px",
  },
  "& dt": { fontWeight: 600 },
  "& dd": { margin: 0 },
  "& a": { color: "inherit", textDecoration: "underline" },
  "& pre, & code": {
    fontSize: 12,
    fontFamily: theme.typography.fonts.mono,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    margin: 0,
  },
}));

function useVerification(storyId: string) {
  const channel = addons.getChannel();
  const [display, setDisplay] = useState<{ report?: Report; message: string }>({
    message: "Waiting for the preview…",
  });
  const replay = useRef<() => void>(() => {});
  const cancelCheck = useRef<() => void>(() => {});
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let pending: Identity | undefined;
    let timer: number;
    function cancel() {
      clearTimeout(timer);
      setChecking(false);
      if (pending) channel.emit(events.cancel, pending);
      pending = undefined;
    }
    function reset(label = "Waiting for the preview…") {
      cancel();
      setDisplay({ message: label });
      timer = window.setTimeout(() => {
        cancel();
        setDisplay({
          message: "Unknown · No reply within 30 seconds. Check the preview and replay.",
        });
      }, 30000);
    }
    function request(key: Ready) {
      if (key.storyId !== storyId || !key.inputRevision) return;
      reset("Checking the current story…");
      pending = { ...key, runId: crypto.randomUUID() };
      setChecking(true);
      channel.emit(events.check, pending);
    }
    function receive(result: Report) {
      if (!pending || !sameRun(pending, result)) return;
      pending = undefined;
      clearTimeout(timer);
      setChecking(false);
      setDisplay({ report: result, message: "" });
    }
    function failed(id?: Identity) {
      if (id && (!pending || !sameRun(pending, id))) return;
      cancel();
      setDisplay({
        message: "Error · The preview could not finish verification. Check the story and replay.",
      });
    }
    const listeners = {
      [events.ready]: request,
      [events.result]: receive,
      [events.failure]: failed,
      [events.changed]: (id: string) => {
        if (storyId === id) reset();
      },
      [UPDATE_STORY_ARGS]: ({ storyId: id }: { storyId: string }) => {
        if (id === storyId) reset();
      },
      [UPDATE_GLOBALS]: () => reset(),
      [STORY_ERRORED]: () => failed(),
      [STORY_THREW_EXCEPTION]: () => failed(),
    };
    for (const [event, listener] of Object.entries(listeners)) channel.on(event, listener);
    cancelCheck.current = () => {
      cancel();
      setDisplay({ message: "Cancelled. Replay to run the checks again." });
    };
    replay.current = () => {
      reset("Replaying the story…");
      channel.emit(FORCE_REMOUNT, { storyId });
    };
    reset();
    channel.emit(events.query, storyId);
    return () => {
      cancel();
      for (const [event, listener] of Object.entries(listeners)) channel.off(event, listener);
    };
  }, [storyId, channel]);
  return {
    ...display,
    // Clipboard permission can settle after Replay or a preview update.
    notify: (result: Report, message: string) => {
      setDisplay((current) => (current.report === result ? { report: result, message } : current));
    },
    checking,
    cancel: () => cancelCheck.current(),
    replay: () => replay.current(),
  };
}

function exportJSON(run: Report) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(run, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = run.storyId + ".verification.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Detail({ item, run }: { item: Verdict; run: Report }) {
  const rule = ruleDefinition(run.policy, item.ruleId);
  const { outcome, source } = item;
  const changed = item.witness?.changed;
  const conflicts = item.witness?.conflicts;
  const conflict = Array.isArray(conflicts) ? conflicts[0] : undefined;
  const mismatch = item.ruleId === "RC01" && Array.isArray(changed) && conflict;
  const action = item.ruleId === "ST08" && item.observed && item.expected;
  return (
    <details data-outcome={outcome} data-rule={item.ruleId}>
      <summary>
        <strong>{outcome === "not_applicable" ? "N/A" : outcome.toUpperCase()}</strong>
        <code>{item.ruleId}</code> ·{" "}
        {mismatch ? (
          <>
            Reuse can keep the previous <mark>{changed.join(", ")}</mark> in{" "}
            <code>{conflict.use}</code> at {conflict.line}:{conflict.column}.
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
          {item.exception && " · exception until " + item.exception.expires}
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

function Results({ run }: { run: Report }) {
  const groups = Object.groupBy(
    run.findings.filter((f) => f.outcome !== "not_applicable"),
    (f) => ruleDefinition(run.policy, f.ruleId).category,
  );
  const { width, height, theme } = run.environment;
  const inactive = run.findings.filter((f) => f.outcome === "not_applicable");
  const severity = (item: Verdict) =>
    ({ error: 0, fail: 1, unknown: 2, pass: 3, not_applicable: 4 })[item.outcome];
  const categories = [
    "Behavior",
    "Rendering",
    "Design system",
    "Accessibility",
    "Speed",
    "Data contracts",
  ] as const;
  const count = (outcome: Verdict["outcome"]) =>
    run.findings.filter((f) => f.outcome === outcome).length;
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

function Panel({ storyId }: { storyId: string }) {
  const { report: run, message, replay, checking, cancel, notify } = useVerification(storyId);
  async function copy(result: Report) {
    try {
      const problems = result.findings.filter((item) =>
        ["error", "fail", "unknown"].includes(item.outcome),
      );
      const items = problems.length
        ? problems
        : result.findings.filter((item) => item.outcome === "pass");
      await navigator.clipboard.writeText([result.storyId, ...items.map(diagnostic)].join("\n"));
      notify(result, "Copied");
    } catch {
      notify(result, "Clipboard unavailable");
    }
  }
  return (
    <PanelBody aria-label="UI Verifier">
      <header>
        <a
          href={"./iframe.html?viewMode=story&id=" + encodeURIComponent(storyId)}
          target="_blank"
          rel="noreferrer"
        >
          {storyId}
        </a>
        <nav aria-label="Verification actions">
          <Button ariaLabel={false} onClick={checking ? cancel : replay}>
            {checking ? "Cancel" : "Replay"}
          </Button>
          <Button ariaLabel={false} disabled={!run} onClick={() => run && copy(run)}>
            Copy diagnostic
          </Button>
          <Button ariaLabel={false} disabled={!run} onClick={() => run && exportJSON(run)}>
            Export JSON
          </Button>
        </nav>
      </header>
      <div role="status">{message}</div>
      {run && <Results key={run.runId} run={run} />}
    </PanelBody>
  );
}

function SelectedStory() {
  const { storyId } = useStorybookState();
  return storyId ? <Panel key={storyId} storyId={storyId} /> : null;
}

addons.register("mcp-b/ui-verifier", () => {
  addons.add("mcp-b/ui-verifier/panel", {
    type: types.PANEL,
    title: "UI Verifier",
    match: ({ viewMode }) => viewMode === "story",
    render: ({ active }) => (
      <AddonPanel active={Boolean(active)}>
        <>{active && <SelectedStory />}</>
      </AddonPanel>
    ),
  });
});
