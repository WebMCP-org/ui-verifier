import * as React from "react";
import type { HealthReport as Health } from "../health/report.ts";
import {
  MetricsTable,
  Bar,
  Filter,
  Options,
  Source,
  groupBy,
  matches,
  number,
  pct,
  useSettings,
} from "./components.tsx";

export function LocalDistribution({ data }: { data: Health }) {
  const files = data.styles.files;
  const counts = [0, 1, 4, 10, 20].map((min, i, a) => ({
    label: ["0", "1–3", "4–9", "10–19", "20+"][i],
    count: files.filter((f) => f.custom.length >= min && f.custom.length < (a[i + 1] ?? Infinity))
      .length,
  }));
  return (
    <section>
      <h2>Local properties</h2>
      <p className="health-note">
        Custom properties per stylesheet, excluding shared tokens and recipe hooks.
      </p>
      <div className="health-bars">
        {counts.map((b) => (
          <div key={b.label}>
            <span>{b.label}</span>
            <Bar value={b.count} total={files.length} />
            <strong>{b.count}</strong>
          </div>
        ))}
      </div>
      <p className="health-note">
        {files.filter((f) => f.custom.length > 0).length} of {files.length} stylesheets define local
        properties.
      </p>
    </section>
  );
}
export function Coverage({ data }: { data: Health }) {
  const stories = data.inventory.stories;
  const played = stories.filter((s) => s.play);
  const { coverageGroup } = useSettings();
  const groups = groupBy(stories, coverageGroup ?? ((s) => s.title.replace(/\/.*/, "")));
  return (
    <section>
      <h2>Interaction coverage</h2>
      <p className="health-note">Stories with a play function, including inherited interactions.</p>
      <div className="health-bars health-wide-labels">
        {[...groups]
          .sort((a, b) => b[1].length - a[1].length)
          .map(([key, group]) => {
            const n = group.filter((s) => s.play).length;
            return (
              <div key={key}>
                <span>{key}</span>
                <Bar value={n} total={group.length} />
                <strong>
                  {n}/{group.length}
                </strong>
              </div>
            );
          })}
      </div>
      <p className="health-note">
        {number(played.filter((s) => s.assertion).length)} of {number(played.length)} play functions
        contain a direct check. See Stories for delegated checks and control wiring.
      </p>
    </section>
  );
}
export function PackageStyles({ data }: { data: Health }) {
  const { owner } = useSettings();
  const rows = data.styles.packages;
  return (
    <section className="health-packages">
      <h2>Consistency by package</h2>
      <p className="health-note">
        Share of CSS declarations that reference a token, contain a literal or recur in an identical
        block in another file. These can overlap. Local properties count once per file and name.
      </p>
      <MetricsTable
        label="Consistency by package"
        columns={["Package", "Tokens", "Literals", "Repeated", "Locals"]}
      >
        {rows.map((r) => (
          <tr key={r.owner}>
            <th scope="row">
              {owner(r.owner)} <small> · {number(r.declarations)} declarations</small>
            </th>
            <td>{pct(r.tokenReferences, r.declarations)}</td>
            <td>{pct(r.literals, r.declarations)}</td>
            <td>{pct(r.repeated, r.declarations)}</td>
            <td>{number(r.localProperties)}</td>
          </tr>
        ))}
      </MetricsTable>
      <p className="health-note">
        Search a package name in Tokens or Reuse to see the source. Shared token definitions are
        excluded. Compare packages with similar responsibilities.
      </p>
    </section>
  );
}

export function LayoutRules({ report }: { report: NonNullable<Health["layout"]> }) {
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("All");
  const { findings, scope, files } = report;
  const violations = findings.filter((f) => f.severity === "violation").length;
  // Number the occurrences on each source line before filtering. A
  // declaration may have two dimensions with the same message.
  const keys = new Map<(typeof findings)[number], string>();
  for (const [location, entries] of groupBy(
    findings,
    (f) => f.file + ":" + f.line + ":" + f.rule,
  )) {
    entries.forEach((entry, i) => keys.set(entry, location + ":" + i));
  }
  const rows = findings.filter(
    (f) =>
      (view === "All" ||
        (view === "Violations" ? f.severity === "violation" : f.severity === "review")) &&
      matches(query, [f.rule, f.message, f.excerpt, f.file].join(" ")),
  );
  const groups = [...groupBy(rows, (f) => f.rule)].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );
  return (
    <section className="health-layout">
      <h2>Layout rules</h2>
      <p>
        {scope && scope + " · "}
        {number(files)} files · {number(violations)} violations ·{" "}
        {number(findings.length - violations)} for review
      </p>
      {findings.length > 0 && (
        <details>
          <summary>Explore layout findings</summary>
          <p className="health-note">
            Violations break a configured rule. Review items need context, such as a pointer
            position measured from the left edge.
          </p>
          <div className="health-controls">
            <Filter label="Filter by rule, property or file" query={query} set={set} />
            <Options choices={["All", "Violations", "Review"]} value={view} onChange={choose} />
          </div>
          <div className="health-rows">
            <p role="status" className="health-note">
              {number(rows.length)} of {number(findings.length)} findings
            </p>
            {groups.map(([rule, items]) => (
              <details key={rule}>
                <summary>
                  <code>{rule}</code>
                  <strong>{number(items.length)}</strong>
                </summary>
                {items.map((item) => (
                  <div className="health-ref" key={keys.get(item)}>
                    <span>
                      {item.severity === "violation" ? "Violation" : "Review"} · {item.message}
                    </span>
                    <Source path={item.file} line={item.line} />
                    <code>{item.excerpt}</code>
                  </div>
                ))}
              </details>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
