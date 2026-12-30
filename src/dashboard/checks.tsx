import * as React from "react";
import type { Issue } from "../health/scorecard.ts";
import {
  type HealthCheck,
  type Inspect,
  Rows,
  StoryLink,
  Source,
  groupBy,
  number,
} from "./components.tsx";

const stories = (n: number) => number(n) + (n === 1 ? " story" : " stories");

type Observation = { key: string; width: number; issue: Issue; step?: string };
type Target = [string, Observation[]];

const labelHelp = {
  hiddenText: [
    "Check text hidden from screen readers",
    "Look for text inside an icon. If it names the action, include it in the control’s name. Decorative text can stay hidden.",
  ],
  mixedText: [
    "Check labels with extra text",
    "Look for counts or initials beside a label. Check that the control’s name still includes the visible words in order.",
  ],
  other: [
    "Compare the visible label and name",
    "For a “Send” button, “Send message” works. “Submit” leaves out the word “Send”.",
  ],
};

function labelContext([, observations]: Target): keyof typeof labelHelp {
  const keys = new Set(
    observations.flatMap((o) => o.issue.contexts?.map((c) => c.key) ?? ["other"]),
  );
  if (keys.size === 1 && keys.has("hiddenText")) return "hiddenText";
  if (keys.size === 1 && keys.has("mixedText")) return "mixedText";
  return "other";
}

function AffectedStories({
  targets,
  byId,
  book,
}: Pick<Inspect, "byId" | "book"> & { targets: Target[] }) {
  return (
    <div className="health-targets">
      <Rows
        rows={targets}
        identify={([key]) => key}
        render={([key, seen]) => {
          const story = byId.get(key);
          const widths = [...new Set(seen.map((item) => item.width))].sort((a, b) => a - b);
          return (
            <div className="health-target">
              {story ? (
                <div>
                  <StoryLink story={story} book={book}>
                    {story.name}
                    <span className="health-sr-only"> in {story.title}</span>
                  </StoryLink>
                  <small>{story.title.split("/").join(" / ")}</small>
                </div>
              ) : (
                <code>{key}</code>
              )}
              <small>{widths.map((w) => number(w) + " px").join(" · ")}</small>
            </div>
          );
        }}
      />
    </div>
  );
}

/** One task per cause. Repeating the check at another width does not add a story. */
export function storyChecks(
  { data, byId, book }: Inspect,
  counterexample: (issue: Issue) => boolean,
): HealthCheck[] {
  const issues = data.verification.samples
    .filter((s) => s.revision === data.revision)
    .flatMap((s) =>
      s.issues
        .filter(
          (issue) =>
            (issue.status === "fail" || issue.status === "error") && !counterexample(issue),
        )
        .map((issue) => ({
          key: s.kind + "/" + issue.id,
          width: s.width,
          issue,
          step: s.screenSteps?.find(
            (row) => row.id === issue.id && row.name === issue.check && row.rule === issue.rule,
          )?.name,
        })),
    );
  return [
    ...groupBy(issues, ({ issue, step }) =>
      JSON.stringify([issue.rule, issue.check, issue.status, step && issue.summary]),
    ),
  ]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([, group]) => {
      const { issue, step } = group[0];
      const targets = [...groupBy(group, (item) => item.key)].sort(([a], [b]) =>
        a.localeCompare(b),
      );
      const error = issue.status === "error";
      const labels = !error && issue.check === "label-content-name-mismatch";
      const uncertain =
        !error && group.every(({ issue: i }) => i.experimental || i.severity === "warn");
      return {
        state: uncertain ? "review" : "failed",
        title: step
          ? issue.summary
          : labels
            ? "Check labels in " + stories(targets.length)
            : error
              ? "Checks stopped in " + stories(targets.length)
              : "Review " + stories(targets.length),
        explanation: step
          ? [step, issue.reason].filter(Boolean).join(" · ")
          : labels
            ? "Some controls may have a different name for screen readers. Check that each name includes the words shown on screen."
            : issue.summary,
        action: labels ? "Review labels" : "Show affected stories",
        details: labels ? (
          <>
            <p>
              Open each example at the width shown and check the control’s name in your browser’s
              accessibility panel.
            </p>
            {[...groupBy(targets, labelContext)].map(([context, rows]) => {
              const [title, help] = labelHelp[context];
              return (
                <div key={context} className="health-label-group">
                  <h3>{title}</h3>
                  <p>{help}</p>
                  <AffectedStories targets={rows} byId={byId} book={book} />
                </div>
              );
            })}
          </>
        ) : (
          <>
            {issue.remedy && <p>{issue.remedy}</p>}
            <AffectedStories targets={targets} byId={byId} book={book} />
          </>
        ),
      };
    });
}

export function sourceChecks({ data }: Inspect): HealthCheck[] {
  const checks: HealthCheck[] = [];
  const { problems, structure } = data.verification;
  const unavailable = [
    ...problems,
    ...data.inventory.unsupported.map((file) => "Unrecognized story file " + file),
    ...structure
      .filter((s) => s.revision === data.revision)
      .flatMap((s) => [...s.pageErrors, ...s.setupErrors]),
  ];
  if (unavailable.length)
    checks.push({
      state: "failed",
      title: "Some checks could not finish",
      explanation:
        "Some examples or results could not be read. Fix these errors before relying on the report.",
      action: "Show errors",
      details: (
        <ul>
          {[...new Set(unavailable)].map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ),
    });
  const violations = data.layout?.findings.filter((f) => f.severity === "violation") ?? [];
  const fileCount = new Set(violations.map((v) => v.file)).size;
  if (fileCount)
    checks.push({
      state: "failed",
      title: "Fix layout rules in " + number(fileCount) + (fileCount === 1 ? " file" : " files"),
      explanation:
        "These styles break a layout rule. Apply the suggested changes, then check the affected screens.",
      action: "Show fixes",
      details: (
        <ul>
          {violations.map((v, i) => (
            <li key={i}>
              <Source path={v.file} line={v.line} />
              {v.message}
            </li>
          ))}
        </ul>
      ),
    });
  const markup = data.markup?.findings;
  if (markup?.length)
    checks.push({
      state: "failed",
      title: "Fix the HTML examples",
      explanation: "These examples may fail when someone copies them into an app.",
      action: "Show examples",
      details: (
        <ul>
          {markup.map((f, i) => (
            <li key={i}>
              <Source path={f.subject} line={f.source.line} />
              {f.summary}
            </li>
          ))}
        </ul>
      ),
    });
  return checks;
}

export function browserChecks({ behavior }: Inspect["data"]): HealthCheck[] {
  const { totals, suites } = behavior;
  if (!totals.length || !suites.length) return [];
  const broken = suites.flatMap((s) =>
    s.results
      .filter((r) => r.state === "Failed" || r.state === "Error")
      .map((r) => ({ name: s.name, engine: r.engine, error: r.state === "Error" })),
  );
  if (broken.length)
    return [
      {
        state: "failed",
        title: "Review failed browser checks",
        explanation:
          "Repeat these tests in the listed browsers. Under All reports, open Test results and choose Browsers to see the failed steps.",
        action: "See failed checks",
        details: (
          <ul>
            {broken.map(({ name, engine, error }) => (
              <li key={engine + "/" + name}>
                {name} · {engine} · {error ? "Could not finish" : "Failed"}
              </li>
            ))}
          </ul>
        ),
      },
    ];
  if (!totals.every((t) => t.passed === suites.length && !t.open && !t.failed)) return [];
  return [
    {
      state: "passed",
      title:
        number(suites.length) +
        (suites.length === 1 ? " test suite passed in " : " test suites passed in ") +
        (totals.length === 1 ? totals[0]?.name : "all " + number(totals.length) + " browsers"),
      details: (
        <p>
          Every group of tests passed in{" "}
          {new Intl.ListFormat("en").format(totals.map((t) => t.name))}. Open All reports, then Test
          results to see what each suite checked.
        </p>
      ),
    },
  ];
}
