import { Startup, StructureSummary } from "./structure.tsx";
import * as React from "react";
import type { HealthReport as Health } from "../health/report.ts";
import {
  type DashboardOptions,
  type DashboardExtras,
  Configuration,
  Extensions,
  DefaultNavigation,
  Button,
  Glyph,
  number,
  date,
  pct,
  keyFor,
  useSettings,
} from "./common.tsx";
import {
  LocalDistribution,
  Coverage,
  PackageStyles,
  LayoutRules,
  Tokens,
  Reuse,
  Stories,
} from "./inventory.tsx";
import { Scans, Platform } from "./platform.tsx";
import { Verification } from "./verification.tsx";
export {
  type DashboardOptions,
  type DashboardExtras,
  type ActionProps,
  type FilterProps,
  type NavigationProps,
  Rows,
  Source,
  StoryRef,
  Bar,
  number,
  pct,
  date,
  keyFor,
  matches,
  shortFile,
  groupBy,
} from "./common.tsx";

const tabs = ["Overview", "Tokens", "Reuse", "Stories", "Verification"] as const;
function Dashboard({ data, book }: { data: Health; book: string }) {
  const { counterexample, books, Navigation = DefaultNavigation } = useSettings();
  const extensions = React.useContext(Extensions);
  const stories = data.inventory.stories;
  const byId = React.useMemo(() => new Map(stories.map((s) => [keyFor(s), s])), [stories]);
  const [tab, change] = React.useState<string>("Overview");
  const { samples, platform, problems } = data.verification;
  const { files, tokens } = data.styles;
  const stale =
    extensions.stale ||
    data.verification.structure.some((s) => s.revision !== data.revision) ||
    samples.some((s) => s.revision !== data.revision) ||
    platform.some((r) => Object.keys(books).some((id) => r.revisions?.[id] !== data.revision));
  const played = stories.filter((s) => s.play).length;
  const reachable = tokens.filter((t) => t.reachable).length;
  const localCount = files.reduce((n, f) => n + f.custom.length, 0);
  const current = samples.filter((s) => s.revision === data.revision);
  const issueIds = new Set(
    current.flatMap((s) =>
      s.issues
        .filter((i) => !counterexample(i) && (i.status === "fail" || i.status === "error"))
        .map((i) => s.kind + "/" + i.id),
    ),
  );
  const total = current.reduce((n, s) => n + s.summary.stories, 0);
  const metrics = [
    {
      value: number(stories.length),
      title: "Stories",
      hint: pct(played, stories.length) + " with play functions",
    },
    {
      value: number(tokens.length),
      title: "Shared tokens",
      hint: pct(reachable, tokens.length) + " used in CSS",
    },
    {
      value: number(localCount),
      title: "Local properties",
      hint: number(files.length) + " stylesheets",
    },
    {
      value: total ? number(issueIds.size) : "—",
      title: "Stories to review",
      hint: total
        ? number(total) + " current scenarios"
        : samples.length
          ? "Earlier build only"
          : "No scan attached",
    },
  ];
  const props = { data, book, byId };
  return (
    <>
      {problems.map((p) => (
        <p role="alert" key={p}>
          {p}
        </p>
      ))}
      {data.inventory.unsupported.map((p) => (
        <p role="alert" key={p}>
          Unrecognized story file <code>{p}</code>
        </p>
      ))}
      {stale && (
        <p className="health-caution">
          <Glyph name="warning" />
          Some browser results predate this source or lack a matching build revision.
        </p>
      )}
      <dl className="health-metrics">
        {metrics.map((m) => (
          <div key={m.title}>
            <dt>{m.title}</dt>
            <dd>{m.value}</dd>
            <dd>{m.hint}</dd>
          </div>
        ))}
      </dl>
      <Navigation
        value={tab}
        select={change}
        tabs={tabs}
        panel={(selected) => {
          switch (selected) {
            case "Tokens":
              return <Tokens data={data} />;
            case "Reuse":
              return <Reuse {...props} />;
            case "Stories":
              return <Stories {...props} />;
            case "Verification":
              return <Verification {...props} />;
            default:
              return (
                <>
                  <div className="health-grid">
                    <Platform data={data} />
                    <Scans data={data} />
                  </div>
                  <div className="health-grid">
                    <LocalDistribution data={data} />
                    <Coverage data={data} />
                  </div>
                  <Startup data={data} />
                  {extensions.overview}
                  <PackageStyles data={data} />
                  {data.layout && <LayoutRules report={data.layout} />}
                  <section>
                    <h2>Reuse candidates</h2>
                    <p>
                      {data.styles.repeated.length} identical declaration blocks in multiple files ·{" "}
                      {data.inventory.inline.repeated.length} repeated inline layouts ·{" "}
                      {data.inventory.duplicates.length} groups of matching story definitions ·{" "}
                      {data.verification.matches.compared
                        ? data.verification.matches.groups.length + " groups of matching viewports"
                        : "No paired captures"}
                    </p>
                    <StructureSummary data={data} />
                  </section>
                </>
              );
          }
        }}
      />
      <details className="health-methods">
        <summary>How to read and refresh this page</summary>
        <p>
          Multiple affected stories can share one cause. A clean run only covers the checks that
          ran.
        </p>
        <p>
          Token usage follows CSS references through theme and preset aliases. CSS includes runtime
          stylesheets and Lit CSS templates. Inline values, dynamic styles and consumer applications
          are outside that count.
        </p>
        {extensions.help}
        <p>
          Source revision <code>{data.revision}</code>.
        </p>
      </details>
    </>
  );
}

/** Reject partial builds before replacing the last usable snapshot. */
function hasCollections(data: Health) {
  return (
    data?.schemaVersion === 1 &&
    typeof data.revision === "string" &&
    data.revision.length > 0 &&
    Number.isFinite(Date.parse(data.collectedAt)) &&
    [
      data.inventory?.stories,
      data.inventory?.duplicates,
      data.inventory?.unsupported,
      data.styles?.tokens,
      data.styles?.files,
      data.styles?.packages,
      data.styles?.literals,
      data.styles?.repeated,
      data.styles?.recipeProperties,
      data.styles?.sharedProperties,
      data.verification?.matches?.groups,
      data.verification?.structure,
      data.verification?.samples,
      data.verification?.platform,
      data.verification?.problems,
      data.behavior?.suites,
      data.behavior?.totals,
    ].every(Array.isArray) &&
    data.styles.literals.every((l) => Array.isArray(l?.hits) && Array.isArray(l.candidates)) &&
    Number.isSafeInteger(data.inventory.inline?.checked) &&
    data.inventory.inline.checked >= 0 &&
    Array.isArray(data.inventory.inline.repeated) &&
    data.inventory.inline.repeated.every(
      (row) =>
        typeof row?.value === "string" &&
        Array.isArray(row.hits) &&
        row.hits.length >= 2 &&
        row.hits.every(
          (hit) =>
            typeof hit?.path === "string" &&
            typeof hit.selector === "string" &&
            Number.isSafeInteger(hit.line),
        ),
    ) &&
    (data.layout === undefined ||
      (Number.isSafeInteger(data.layout?.files) &&
        data.layout.files >= 0 &&
        (data.layout.scope === undefined || typeof data.layout.scope === "string") &&
        Array.isArray(data.layout.findings) &&
        data.layout.findings.every(
          (f) =>
            typeof f?.file === "string" &&
            typeof f.rule === "string" &&
            typeof f.message === "string" &&
            typeof f.excerpt === "string" &&
            Number.isInteger(f.line) &&
            (f.severity === "violation" || f.severity === "review"),
        ))) &&
    data.styles.files.every((file) => Array.isArray(file?.custom)) &&
    data.verification.samples.every((sample) => Array.isArray(sample?.issues)) &&
    data.verification.structure.every(
      (sample) =>
        typeof sample?.engine === "string" &&
        Number.isSafeInteger(sample.checked) &&
        Number.isSafeInteger(sample.viewport?.width) &&
        Number.isSafeInteger(sample.viewport.height) &&
        [sample.skipped, sample.pageErrors, sample.setupErrors].every(
          (ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string"),
        ) &&
        Array.isArray(sample.groups) &&
        sample.groups.every(
          (group) =>
            Array.isArray(group?.variants) &&
            group.variants.every((v) => Array.isArray(v?.stories)),
        ),
    ) &&
    data.verification.platform.every((run) => Array.isArray(run?.checks))
  );
}

function SnapshotLink({ file }: { file: Blob }) {
  const anchor = React.useRef<HTMLAnchorElement>(null);
  React.useLayoutEffect(() => {
    const link = anchor.current;
    if (!link) return;
    // A second request for health.json can return another revision or fail.
    const url = URL.createObjectURL(file);
    link.href = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <a ref={anchor} download="design-health.json">
      <Glyph name="download" />
      JSON
    </a>
  );
}

/** Mount in a docs page, with optional host controls and project-specific checks. */
export function HealthDashboard<T extends Health = Health>({
  options,
  book,
  extend,
  validate,
}: {
  options: DashboardOptions;
  book: string;
  extend?: (report: T) => DashboardExtras;
  validate?: (report: T) => boolean;
}) {
  const [generation, refresh] = React.useReducer((n: number) => n + 1, 0);
  const [snapshot, setSnapshot] = React.useState<{ data: T; file: Blob }>();
  const data = snapshot?.data;
  const [error, setError] = React.useState(false);
  const [pending, setPending] = React.useState(true);
  React.useEffect(() => {
    const controller = new AbortController();
    void fetch(new URL("./health.json", window.location.href), {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Missing health data");
        const file = await response.blob();
        const report = JSON.parse(await file.text()) as T;
        if (!hasCollections(report) || (validate && !validate(report)))
          throw new Error("Unsupported health report");
        if (!controller.signal.aborted) setSnapshot({ data: report, file });
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [generation, validate]);
  return (
    <Configuration.Provider value={options}>
      <div className="system-health">
        <header>
          <div>
            <h1>Design system health</h1>
            <p className="health-note">
              {Object.values(options.books).join(" · ")}
              {data && " · " + date(data.collectedAt)}
            </p>
          </div>
          <div className="health-actions">
            <Button
              kind="refresh"
              onClick={() => {
                if (pending) return;
                setPending(true);
                setError(false);
                refresh();
              }}
              aria-disabled={pending}
            >
              <Glyph name="refresh" />
              {pending ? "Loading…" : "Refresh"}
            </Button>
            {snapshot && <SnapshotLink file={snapshot.file} />}
          </div>
        </header>
        {error && (
          <p role="alert">
            Couldn’t load the latest health snapshot.{" "}
            {data
              ? "Showing the last successful refresh."
              : "Check that the preview was built with health data."}
          </p>
        )}
        {data && (
          <Extensions.Provider value={extend?.(data) ?? {}}>
            <Dashboard data={data} book={book} />
          </Extensions.Provider>
        )}
      </div>
    </Configuration.Provider>
  );
}
