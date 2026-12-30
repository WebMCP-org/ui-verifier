import * as React from "react";
import { keyboardChecks } from "./keyboard.tsx";
import { calibrationChecks } from "./calibration.tsx";
import { screenGaps } from "./screens.tsx";
import { journeyChecks } from "./journeys.tsx";
import { browserChecks, sourceChecks, storyChecks } from "./checks.tsx";
import {
  Button,
  Extensions,
  Glyph,
  type HealthCheck,
  type Inspect,
  useSettings,
} from "./components.tsx";

const priority = { failed: 0, review: 1, pending: 2, passed: 3 };
type Actionable = Exclude<HealthCheck, { state: "passed" }>;

function Mark({ state }: { state: HealthCheck["state"] }) {
  const { icons } = useSettings();
  return (
    <span className="health-mark" data-state={state} aria-hidden="true">
      {state === "passed" ? (
        icons?.pass ? (
          <Glyph name="pass" />
        ) : (
          "✓"
        )
      ) : state === "pending" ? (
        "i"
      ) : (
        "!"
      )}
    </span>
  );
}

function NextAction({ check }: { check: Actionable | undefined }) {
  const [open, toggle] = React.useState(false);
  const id = React.useId();
  const { Highlights } = useSettings();
  return (
    <section className="health-next" aria-labelledby={id + "-title"}>
      <h2 id={id + "-title"} aria-live="polite" aria-atomic="true">
        <Mark state={check?.state ?? "passed"} />
        {check?.title ?? "No issues to review"}
      </h2>
      {!check && <p>The completed checks found nothing that needs a fix.</p>}
      {check && !Highlights && <p>{check.explanation}</p>}
      {check && (
        <>
          <Button
            kind="primary"
            aria-controls={id}
            aria-expanded={open}
            onClick={() => toggle(!open)}
          >
            {open ? "Hide details" : check.action}
            {!open && <Glyph name="next" />}
          </Button>
          <div id={id} className="health-review" hidden={!open}>
            {open && (
              <>
                {Highlights && <p>{check.explanation}</p>}
                {check.details}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function Summary({ stale, ...props }: Inspect & { stale: boolean }) {
  const { data } = props;
  const { counterexample, verifyCommand, books, Highlights } = useSettings();
  const { summary, setup } = React.useContext(Extensions);
  const current = data.verification.samples.filter((s) => s.revision === data.revision);
  const hasCurrentRuns = data.verification.platform.some((run) =>
    Object.keys(books).every((name) => run.revisions?.[name] === data.revision),
  );
  const checks = [
    ...sourceChecks(props),
    ...keyboardChecks(props),
    ...calibrationChecks(props),
    ...(hasCurrentRuns ? browserChecks(data) : []),
    ...storyChecks(props, counterexample),
    ...screenGaps(props),
    ...(summary ?? []),
  ];
  const missing =
    !current.some((s) => s.summary.stories) && !(hasCurrentRuns && data.behavior.checked);
  const unfinished = data.behavior.totals.some((t) => t.open > 0);
  if (stale || missing || unfinished)
    checks.push({
      state: "pending",
      title: stale
        ? missing
          ? "Results are out of date"
          : "Some results are out of date"
        : missing
          ? "No story scans yet"
          : "Some checks haven’t run",
      explanation: stale
        ? "Some results are from an earlier version. The summary only includes checks for this build."
        : missing
          ? "Run the checks to find controls that are hard to use, labels that are missing or text that gets cut off."
          : "This build has results for only some of the planned browser checks. Run the missing checks before drawing a conclusion.",
      action: "Show how to check",
      details: setup ?? (
        <p>
          {verifyCommand ? (
            <>
              Run <code>{verifyCommand}</code> against this build, then refresh the report.
            </>
          ) : (
            "Run your project’s browser checks and rebuild the health report. Refresh this page when the new results are available."
          )}
        </p>
      ),
    });
  if (
    !checks.some((check) => check.state !== "passed") &&
    current.some((s) => s.issues.some((i) => i.status === "unknown" && !counterexample(i)))
  ) {
    checks.push({
      state: "review",
      title: "Some checks need a closer look",
      explanation:
        "The automated checks couldn’t decide whether some stories pass. Review those examples before signing off.",
      action: "Show what to check",
      details: (
        <p>
          Open All reports, select Test results and choose Unknown. Each example explains what the
          check couldn’t determine.
        </p>
      ),
    });
  }
  // A reuse suggestion must never displace stale or inconclusive scan results.
  if (!stale) checks.push(...journeyChecks(data.comparison));
  const sorted = checks.sort((a, b) => priority[a.state] - priority[b.state]);
  const lead = sorted[0]?.state === "passed" ? undefined : sorted[0];
  const rest = lead ? sorted.slice(1) : sorted;
  const onlyPassed = rest.every((check) => check.state === "passed");
  const action = <NextAction key={data.revision + "/" + lead?.title} check={lead} />;
  const failed = lead?.state === "failed";
  return (
    <>
      {failed && action}
      {Highlights && (
        <div className="health-highlights">
          <Highlights data={data} book={props.book} />
        </div>
      )}
      <div className="health-summary">
        {!failed && action}
        {rest.length > 0 && (
          <details className="health-checklist" open={!onlyPassed}>
            <summary>{onlyPassed ? "What passed" : "Other checks"}</summary>
            {rest.map((check, i) => (
              <details key={check.title + i}>
                <summary>
                  <Mark state={check.state} />
                  {check.title}
                </summary>
                {check.state !== "passed" && <p>{check.explanation}</p>}
                {check.details}
              </details>
            ))}
          </details>
        )}
      </div>
    </>
  );
}
