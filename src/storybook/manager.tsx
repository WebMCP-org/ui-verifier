import * as React from "react";
import { addons, types, useStorybookApi, useStorybookState } from "storybook/manager-api";
import { AddonPanel, Button } from "storybook/internal/components";
import { styled } from "storybook/theming/emotion";
import { diagnostic, type Report } from "../policy/report.ts";
import { Results } from "./panel/results.tsx";
import { useVerification } from "./panel/use-verification.ts";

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

function Panel({ storyId, refId }: { storyId: string; refId?: string }) {
  const api = useStorybookApi();
  const { previewHref } = api.getStoryHrefs(storyId, { refId });
  const {
    report: run,
    message,
    replay,
    checking,
    cancel,
    notify,
  } = useVerification(storyId, refId);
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
        <a href={previewHref} target="_blank" rel="noreferrer">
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
  const { storyId, refId, refs } = useStorybookState();
  if (!storyId || (refId && !refs[refId])) return null;
  return <Panel key={JSON.stringify([refId, storyId])} storyId={storyId} refId={refId} />;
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
