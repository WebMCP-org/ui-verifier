import * as React from "react";
import type { KeyboardEvidence, KeyboardRun } from "../health/keyboard.ts";
import {
  type HealthCheck,
  type Inspect,
  Rows,
  StoryRef,
  groupBy,
  matches,
  number,
  useSettings,
} from "./components.tsx";
import { labels, ResultRing } from "./result-ring.tsx";

const missing = {
  older: "This keyboard scan belongs to a different build. Run it again on the current Storybook.",
  missing: "No keyboard scan was found. Save the JSON report in the configured evidence folder.",
  invalid:
    "This keyboard scan is incomplete or inconsistent. Save the full output of verify-ui focus with --book and --json.",
};

function totals(runs: KeyboardEvidence[]) {
  const counts = { pass: 0, fail: 0, unknown: 0, error: 0 };
  let skipped = 0;
  let blocked = 0;
  let unavailable = 0;
  for (const run of runs) {
    if ("unavailable" in run) {
      unavailable++;
      continue;
    }
    if (run.stories.every((s) => !s.passed && !s.issues.length)) unavailable++;
    for (const story of run.stories) {
      skipped += story.skipped;
      counts.pass += story.passed;
      for (const issue of story.issues) {
        if (issue.position) counts[issue.outcome]++;
        else blocked++;
      }
    }
  }
  const checked = counts.pass + counts.fail + counts.unknown + counts.error;
  return { counts, checked, skipped, blocked, unavailable };
}

function firstFailure(runs: KeyboardEvidence[], byId: Inspect["byId"]) {
  const group = results(runs, byId, "", {}).groups[0]![1];
  const { story, id, issue } = group[0]!;
  const title = story?.title.split("/").at(-1) ?? id;
  const count = new Set(group.map((row) => row.id)).size;
  if (group.length === 1) return title + " · " + (story?.name ?? id) + ". " + issue.summary;
  return (
    "Start with " +
    title +
    ". " +
    number(group.length) +
    " checks failed in " +
    number(count) +
    (count === 1 ? " story. " : " stories. ") +
    issue.summary
  );
}

export function keyboardChecks(props: Inspect): HealthCheck[] {
  const runs = props.data.keyboard;
  if (!runs?.length) return [];
  const { counts, checked, blocked, unavailable } = totals(runs);
  const details = <Keyboard {...props} query="" />;
  const action = "Review keyboard results";
  if (counts.fail)
    return [
      {
        state: "failed",
        title:
          number(counts.fail) +
          (counts.fail === 1 ? " keyboard check failed" : " keyboard checks failed"),
        explanation: firstFailure(runs, props.byId),
        action,
        details,
      },
    ];
  if (counts.error || counts.unknown || blocked)
    return [
      {
        state: "review",
        title: "Check where keyboard focus went",
        explanation:
          "Some actions could not be verified. Review the affected stories before signing off.",
        action,
        details,
      },
    ];
  if (unavailable || !checked)
    return [
      {
        state: "pending",
        title: "Keyboard evidence is incomplete",
        explanation: "Check the scan files and choose a story with an enabled control.",
        action,
        details,
      },
    ];
  return [
    {
      state: "passed",
      title:
        number(checked) + (checked === 1 ? " keyboard check passed" : " keyboard checks passed"),
      details,
    },
  ];
}

function replay(run: KeyboardRun, id: string, position: number | undefined) {
  if (run.selection === "control" && !position)
    return <p>Retry the original control number after checking the story can load.</p>;
  if (run.selector)
    return (
      <p>
        Use the original custom selector and the same viewport. The selector stays in your project.
      </p>
    );
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(id)) return <p>Replay this story in your project.</p>;
  const command = [
    "verify-ui focus storybook-static --story " + id,
    position && "--control " + position,
    "--width " + run.width + " --height " + run.height + " --theme " + run.theme,
    run.key === "Space" && "--key Space",
    run.play && "--played",
    run.escape === "off" && "--no-escape",
    run.settleMs !== 250 && "--settle-ms " + run.settleMs,
    run.settleMs >= 15000 && "--timeout 120000",
    run.fixedTime && "--fixed-time " + run.fixedTime,
  ]
    .filter(Boolean)
    .join(" ");
  return <pre>{command}</pre>;
}

function Scan({ run, name }: { run: KeyboardRun; name: string }) {
  const { counts, checked, skipped, blocked } = totals([run]);
  const eligible = run.stories.filter((story) => story.controls > 0);
  const exercised = eligible.filter((story) => story.controls > story.skipped).length;
  return (
    <section>
      <h3>
        {name} · {run.width} × {run.height} {run.theme}
      </h3>
      <ResultRing label={name + " keyboard controls by result"} counts={counts} />
      <p>
        {number(checked)} of {number(checked + skipped)} controls checked
        {eligible.length > 1 &&
          ` in ${number(exercised)} of ${number(eligible.length)} eligible stories`}
        .
        {skipped > 0 && (
          <>
            {" "}
            {number(skipped)} skipped{" "}
            {run.selection === "control" ? "outside the selected position" : "by sampling"}.
          </>
        )}
        {run.selection === "sample" && exercised < eligible.length && (
          <>
            {" "}
            Use <code>--sample-variants</code> to check at least one control in every eligible
            story.
          </>
        )}
        {blocked > 0 && (
          <>
            {" "}
            {number(blocked)} {blocked === 1 ? "story needs" : "stories need"} review before
            activation.
          </>
        )}
      </p>
      <p className="health-note">
        {run.key} · {run.play ? "After play" : "Initial view"} · {run.browser}
        {run.selection === "variants" && " · Variant sample"}
        {run.selection === "sample" && " · Component sample"}
        {run.selector && " · Custom selector"}
        {run.escape === "off" && " · Escape not checked"}
      </p>
    </section>
  );
}

function bookLabel(names: Record<string, string>, id: string) {
  return Object.hasOwn(names, id) ? (names[id] ?? id) : id;
}

function results(
  runs: KeyboardEvidence[],
  byId: Inspect["byId"],
  query: string,
  names: Record<string, string>,
) {
  const issues = runs.flatMap((run, scan) => {
    if ("unavailable" in run) return [];
    const name = bookLabel(names, run.book);
    return run.stories.flatMap(({ id, issues }) => {
      const story = byId.get(run.book + "/" + id);
      return issues.map((issue) => ({ story, id, issue, run, scan, name }));
    });
  });
  const filtered = issues.filter(({ story, id, issue, run, name }) =>
    matches(
      query,
      [
        name,
        story?.title,
        story?.name,
        id,
        issue.position,
        issue.summary,
        labels[issue.outcome],
        issue.outcome,
        run.key,
        run.theme,
        run.width,
      ].join(" "),
    ),
  );
  // Keep each replay tied to its own scan, but surface observed failures
  // before unverified actions across all books.
  const groups = [
    ...groupBy(filtered, ({ scan, story, id, issue }) =>
      JSON.stringify([
        scan,
        story?.title ?? id,
        issue.outcome,
        issue.summary,
        issue.clickBeforeKey,
        issue.tooltipDismissed,
      ]),
    ),
  ];
  const order = { fail: 0, error: 1, unknown: 2 };
  groups.sort(
    ([, a], [, b]) =>
      order[a[0]!.issue.outcome] - order[b[0]!.issue.outcome] || b.length - a.length,
  );
  return { groups, hasIssues: issues.length > 0 };
}

export function Keyboard({ data, book, byId, query }: Inspect & { query: string }) {
  const { bookName } = useSettings();
  const runs = data.keyboard ?? [];
  const { groups, hasIssues } = results(runs, byId, query, bookName);
  return (
    <>
      <div className="health-keyboard-scans">
        {runs.map((run, index) =>
          "unavailable" in run ? (
            <p key={index}>{missing[run.unavailable]}</p>
          ) : (
            <Scan key={index} run={run} name={bookLabel(bookName, run.book)} />
          ),
        )}
      </div>
      {hasIssues && (
        <Rows
          rows={groups}
          identify={([id]) => id}
          render={([, items]) => {
            const { issue, story, id, name, run } = items[0]!;
            return (
              <details>
                <summary>
                  <span className="health-keyboard-result">
                    <span className="health-line">
                      <span>{story?.title.split("/").join(" / ") ?? id}</span>
                      <strong data-screen-result={issue.outcome}>
                        {labels[issue.outcome]} · {number(items.length)}
                      </strong>
                    </span>
                    <small>
                      {name} · {run.width}px {run.theme} · {issue.summary}
                    </small>
                  </span>
                </summary>
                {issue.clickBeforeKey && (
                  <p>
                    Check for a click in focus or scroll handling. The runner stopped before sending
                    a key.
                  </p>
                )}
                {issue.tooltipDismissed && (
                  <p>The first Escape dismissed a tooltip. The next reached the popup.</p>
                )}
                {[...groupBy(items, (r) => r.id)].map(([key, targets]) => {
                  const first = targets[0]!;
                  const positions = targets
                    .map((t) => t.issue.position)
                    .filter((p) => p !== undefined);
                  return (
                    <div key={key}>
                      {first.story ? (
                        <StoryRef story={first.story} book={book} />
                      ) : (
                        <strong>{key}</strong>
                      )}
                      {positions.length > 0 && (
                        <p>
                          {positions.length === 1 ? "Control" : "Controls"} {positions.join(", ")}
                          {positions.length > 1
                            ? ". Replay the first example or change the control number."
                            : ""}
                        </p>
                      )}
                      {replay(run, key, first.issue.position)}
                    </div>
                  );
                })}
              </details>
            );
          }}
        />
      )}
    </>
  );
}
