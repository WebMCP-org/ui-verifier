import * as React from "react";
import { suiteTimings } from "../health/behavior.ts";
import type { HealthReport as Health } from "../health/report.ts";
import {
  MetricsTable,
  type Inspect,
  Rows,
  StoryRef,
  Glyph,
  groupBy,
  matches,
  date,
  number,
  useSettings,
} from "./components.tsx";

function elapsed(ms: number) {
  return ms < 1000 ? number(ms) + " ms" : number(ms / 1000) + " s";
}

export function Platform({ data }: { data: Health }) {
  const { totals, suites, passed, checked } = data.behavior;
  if (!suites.length || !totals.length) return null;
  const [slowest] = suiteTimings(data.behavior);
  return (
    <section className="health-platform">
      <h2>Browser behavior</h2>
      <p className="health-note">
        {checked
          ? number(passed) + " of " + number(checked) + " current comparisons passed"
          : "No completed comparisons for this build."}
      </p>
      {slowest && (
        <p className="health-note">
          {slowest.name} on {slowest.engine} took the longest of the measured suites
          {" (" + elapsed(slowest.durationMs) + ")."}
        </p>
      )}
      <div className="health-matrix">
        <table aria-label="Suites by browser">
          <thead>
            <tr>
              <th scope="col">Browser</th>
              <th scope="col">Passed</th>
              <th scope="col">Failed</th>
              <th scope="col">Open</th>
            </tr>
          </thead>
          <tbody>
            {totals.map((t) => (
              <tr key={t.browser}>
                <th scope="row">{t.name}</th>
                <td className={t.passed === suites.length ? "health-success" : ""}>
                  {t.passed}/{suites.length}
                </td>
                <td className={t.failed ? "health-failure" : ""}>{t.failed}</td>
                <td>{t.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="health-note">
        Open includes older, unfinished and missing runs. Failures include runner errors.
      </p>
      <details>
        <summary>Compare {suites.length} suites</summary>
        <table aria-label="Results by suite">
          <thead>
            <tr>
              <th scope="col">Suite</th>
              {totals.map((t) => (
                <th key={t.browser} scope="col">
                  {t.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {suites.map((s) => (
              <tr key={s.suite}>
                <th scope="row">{s.name}</th>
                {s.results.map((r) => (
                  <td key={r.browser} className={stateClass(r.state)}>
                    {r.state === "Passed" ? (
                      <>
                        <Glyph name="pass" />
                        {r.count}
                        <span className="health-sr-only"> passed</span>
                      </>
                    ) : (
                      r.state
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="health-note">
          Open Browsers under Test results for individual checks, story links and replay commands.
        </p>
      </details>
    </section>
  );
}

function stateClass(state: string) {
  if (state === "Passed") return "health-success";
  if (state === "Failed" || state === "Error") return "health-failure";
  return "health-note";
}

export function BrowserChecks({ data, book, byId, query }: Inspect & { query: string }) {
  const { replay } = useSettings();
  const rows = data.behavior.suites
    .flatMap(({ name, suite, results }) =>
      results.map(({ browser, engine, state, durationMs }) => {
        const run = data.verification.platform.find(
          (r) => r.browser === browser && r.suite === suite,
        );
        const title = [name, suite, engine, state].join(" ");
        const showAll = matches(query, title);
        const checks = (run?.checks ?? []).filter(
          (c) =>
            showAll || matches(query, [title, c.label, c.reason, c.storyId, c.outcome].join(" ")),
        );
        return { name, suite, browser, engine, state, durationMs, run, checks, showAll };
      }),
    )
    .filter((r) => r.showAll || r.checks.length);
  // Lead with current failures, followed by gaps, then passing runs.
  const order = ["Error", "Failed", "Unknown", "Older", "Missing", "Passed"];
  rows.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  return (
    <Rows
      rows={rows}
      identify={(r) => r.suite + "/" + r.browser}
      render={({ name, suite, browser, engine, state, durationMs, run, checks }) => (
        <details className="health-browser-checks">
          <summary>
            <span>
              {name}
              <small>
                {engine} {run?.version} {run && " · " + date(run.started)}
                {durationMs !== undefined && " · " + elapsed(durationMs)}
              </small>
            </span>
            <strong className={stateClass(state)}>{state}</strong>
          </summary>
          {replay && <pre>{replay(browser, suite)}</pre>}
          {state === "Older" && (
            <p className="health-note">These checks belong to an earlier build.</p>
          )}
          {!run && <p>No saved result for this browser and suite.</p>}
          {[...groupBy(checks, (c) => c.renderer + "/" + c.storyId)].map(([key, items]) => {
            const story = byId.get(key);
            return (
              <React.Fragment key={key}>
                {story && <StoryRef book={book} story={story} />}
                <ul>
                  {items.map((c, i) => (
                    <li key={i}>
                      <strong
                        className={
                          c.outcome === "pass"
                            ? "health-success"
                            : c.outcome === "unknown"
                              ? "health-note"
                              : "health-failure"
                        }
                      >
                        {c.outcome}
                      </strong>{" "}
                      {c.label ?? c.reason}
                    </li>
                  ))}
                </ul>
              </React.Fragment>
            );
          })}
        </details>
      )}
    />
  );
}

export function Scans({ data }: { data: Health }) {
  const { bookName, verifyCommand } = useSettings();
  const { samples } = data.verification;
  if (!samples.length)
    return (
      <section>
        <h2>UI Verifier</h2>
        <p>
          No scan attached.
          {verifyCommand && (
            <>
              {" "}
              Run <code>{verifyCommand}</code> with the static previews.
            </>
          )}
        </p>
      </section>
    );
  return (
    <section>
      <h2>UI Verifier</h2>
      <p className="health-note">
        Story counts by scenario. A story can have both failures and unknowns.
      </p>
      <div className="health-matrix">
        <MetricsTable
          label="Story counts by scenario"
          columns={["Scenario", "Stories", "Failed", "Unknown", "Errors"]}
        >
          {samples.map((s) => (
            <tr key={[s.kind, s.theme, s.width, s.height, s.browser, s.capturedAt].join("/")}>
              <th scope="row">
                {bookName[s.kind]} · {s.width} {s.theme}
                {s.revision !== data.revision && <small> · Earlier</small>}
              </th>
              <td>{s.summary.stories}</td>
              <td className={s.summary.failed ? "health-failure" : ""}>{s.summary.failed}</td>
              <td>{s.summary.unknown}</td>
              <td className={s.summary.errors ? "health-failure" : ""}>{s.summary.errors}</td>
            </tr>
          ))}
        </MetricsTable>
      </div>
      <p className="health-note">
        The summary groups current findings by check and counts each story once per group. It leaves
        out intentional counterexamples. Last scan{" "}
        {date(
          samples
            .map((s) => s.capturedAt)
            .reduce((latest, current) => (current > latest ? current : latest)),
        )}
        .
      </p>
    </section>
  );
}
