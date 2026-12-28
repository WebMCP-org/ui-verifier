import { hasCollections } from "./snapshot.ts";
import { Summary } from "./summary.tsx";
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
} from "./components.tsx";
import { LocalDistribution, Coverage, PackageStyles, LayoutRules } from "./overview.tsx";
import { Tokens } from "./tokens.tsx";
import { Reuse } from "./reuse.tsx";
import { Stories } from "./stories.tsx";
import { MarkupSummary } from "./markup.tsx";
import { Verification } from "./verification.tsx";

export { TokenDetails, matchesToken, tokenUsage } from "./tokens.tsx";
export { readHealthPage } from "./page.ts";

const tabs = ["Overview", "Styles", "Reuse", "Stories", "Test results"] as const;
function Dashboard({ data, book, file }: { data: Health; book: string; file?: Blob }) {
  const { books, Navigation = DefaultNavigation } = useSettings();
  const [expanded, setExpanded] = React.useState(false);
  const extensions = React.useContext(Extensions);
  const stories = data.inventory.stories;
  const byId = React.useMemo(() => new Map(stories.map((s) => [keyFor(s), s])), [stories]);
  const [tab, change] = React.useState<string>("Overview");
  const { samples, platform } = data.verification;
  const { files, tokens } = data.styles;
  const stale =
    extensions.stale ||
    data.calibration?.status === "Older build" ||
    data.comparison?.status === "Older build" ||
    data.verification.structure.some((s) => s.revision !== data.revision) ||
    samples.some((s) => s.revision !== data.revision) ||
    platform.some((r) => Object.keys(books).some((id) => r.revisions?.[id] !== data.revision));
  const props = { data, book, byId };
  return (
    <>
      <Summary {...props} stale={!!stale} />
      <details
        className="health-reports"
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary>All reports</summary>
        {expanded && (
          <>
            <div className="health-line health-report-info">
              <p className="health-note">
                {Object.values(books).join(" · ")} · {date(data.collectedAt)}
              </p>
              {file && (
                <div className="health-actions">
                  <SnapshotLink file={file} />
                </div>
              )}
            </div>
            <Navigation
              value={tab}
              select={change}
              tabs={tabs}
              panel={(selected) => {
                switch (selected) {
                  case "Styles":
                    return <Tokens data={data} />;
                  case "Reuse":
                    return <Reuse {...props} />;
                  case "Stories":
                    return <Stories {...props} />;
                  case "Test results":
                    return <Verification {...props} />;
                  default:
                    return (
                      <>
                        {extensions.overview}
                        <div className="health-grid">
                          <LocalDistribution data={data} />
                          <Coverage data={data} />
                        </div>
                        <Startup data={data} />
                        {data.markup !== undefined && <MarkupSummary report={data.markup} />}
                        <PackageStyles data={data} />
                        {data.layout && <LayoutRules report={data.layout} />}
                        <section>
                          <h2>Reuse candidates</h2>
                          <p>
                            {data.styles.repeated.length} identical declaration blocks in multiple
                            files · {data.inventory.inline.repeated.length} repeated inline layouts
                            · {data.inventory.duplicates.length} groups of matching story
                            definitions ·{" "}
                            {data.verification.matches.compared
                              ? data.verification.matches.groups.length +
                                " groups of matching viewports"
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
              <summary>About this report</summary>
              <p className="health-inventory">
                {number(stories.length)} stories · {number(tokens.length)} shared style tokens ·{" "}
                {number(files.length)} stylesheets
              </p>
              <p>
                {pct(stories.filter((s) => s.play).length, stories.length)} of stories have a play
                function that can run interactions. Static examples can be useful without one.
              </p>
              <p>
                Multiple affected stories can share one cause. A clean run only covers the checks
                that ran.
              </p>
              <p>
                Token counts include stylesheets, CSS templates, static var() strings and recognized
                property reads in component code. References follow theme and preset aliases.
                Dynamic names and consumer apps can still use other tokens.
              </p>
              {extensions.help}
              <p>
                Source revision <code>{data.revision}</code>.
              </p>
            </details>
          </>
        )}
      </details>
    </>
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

async function healthFile(signal: AbortSignal, file?: Blob) {
  if (file) return file;
  const response = await fetch(new URL("./health.json", window.location.href), {
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Missing health data");
  return response.blob();
}

/** Mount in Storybook, or supply a saved UTF-8 snapshot to run without a server. */
export function HealthDashboard<T extends Health = Health>({
  options,
  book,
  extend,
  validate,
  file,
}: { options: DashboardOptions; book: string; file?: Blob } & (
  | { validate?: never; extend?: never }
  | { validate: (report: Health) => report is T; extend: (report: T) => DashboardExtras }
)) {
  const [generation, refresh] = React.useReducer((n: number) => n + 1, 0);
  const [snapshot, setSnapshot] = React.useState<{ data: Health; file: Blob; custom?: T }>();
  const data = snapshot?.data;
  const [error, setError] = React.useState(false);
  const [pending, setPending] = React.useState(true);
  React.useEffect(() => {
    const controller = new AbortController();
    void healthFile(controller.signal, file)
      .then(async (file) => {
        const report: unknown = JSON.parse(await file.text());
        if (!hasCollections(report)) throw new Error("Unsupported health report");
        if (controller.signal.aborted) return;
        if (!validate) setSnapshot({ data: report, file });
        else if (validate(report)) setSnapshot({ data: report, file, custom: report });
        else throw new Error("Unsupported project health data");
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [generation, validate, file]);
  // Storybook's relative links have no destination in a saved file. A host
  // can supply permanent story or source URLs through its normal resolver.
  const settings = file && !options.href ? { ...options, href: () => null } : options;
  return (
    <Configuration.Provider value={settings}>
      <div className="system-health">
        <header>
          <h1>Design system health</h1>
          <div className="health-actions">
            {file ? (
              data && <SnapshotLink file={snapshot.file} />
            ) : (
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
            )}
          </div>
        </header>
        {error && (
          <p role="alert">
            {file
              ? "Couldn’t open the saved health report."
              : "Couldn’t load the latest health snapshot."}{" "}
            {data
              ? file
                ? "Showing the last report that opened successfully."
                : "Showing the last successful refresh."
              : !file && "Check that the preview was built with health data."}
          </p>
        )}
        {data && (
          <Extensions.Provider value={snapshot.custom && extend ? extend(snapshot.custom) : {}}>
            <Dashboard data={data} book={book} file={file ? undefined : snapshot.file} />
          </Extensions.Provider>
        )}
      </div>
    </Configuration.Provider>
  );
}
