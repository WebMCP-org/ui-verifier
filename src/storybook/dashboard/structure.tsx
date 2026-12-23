import * as React from "react";
import {
  type Inspect,
  Options,
  Rows,
  StoryRef,
  date,
  matches,
  number,
  useSettings,
} from "./common.tsx";

export function Startup({ data }: Pick<Inspect, "data">) {
  const { bookName } = useSettings();
  const samples = data.verification.structure.filter((s) => s.revision === data.revision);
  if (!samples.length) return null;
  return (
    <section className="health-packages">
      <h2>Story startup</h2>
      <p className="health-note">
        Each story opens in a fresh context before interactions. An inspected story can still throw
        an error. See Reuse → Layout for the affected stories.
      </p>
      <div className="health-matrix">
        <table aria-label="Story startup by browser">
          <thead>
            <tr>
              <th scope="col">Storybook and browser</th>
              <th scope="col">Inspected</th>
              <th scope="col">Skipped</th>
              <th scope="col">Page errors</th>
              <th scope="col">Setup errors</th>
            </tr>
          </thead>
          <tbody>
            {samples.map((s) => (
              <tr key={s.book + "/" + s.engine}>
                <th scope="row">
                  {bookName[s.book]} · {s.engine}
                </th>
                <td>{number(s.checked)}</td>
                <td>{number(s.skipped.length)}</td>
                <td className={s.pageErrors.length ? "health-failure" : ""}>
                  {number(s.pageErrors.length)}
                </td>
                <td>{number(s.setupErrors.length)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="health-note">
        Error columns count affected stories. Setup errors come from browser instrumentation.
      </p>
    </section>
  );
}

export function StructureSummary({ data }: Pick<Inspect, "data">) {
  const current = data.verification.structure.filter((s) => s.revision === data.revision);
  if (!current.length) return null;
  // Do not count the same candidate once per engine.
  const count = (kind: string) =>
    number(
      new Set(
        current.flatMap((s) =>
          s.groups.filter((g) => g.kind === kind).map((g) => s.book + "/" + g.label),
        ),
      ).size,
    );
  return (
    <p>
      {count("Row sizes")} row classes with several sizes · {count("Nested surfaces")} nested
      surface pairs · {count("Part ownership")} parts inside another component
    </p>
  );
}

export function Structure({ data, book, byId, query }: Inspect & { query: string }) {
  const { bookName } = useSettings();
  const samples = data.verification.structure;
  const engines = [...new Set(samples.map((s) => s.engine))];
  const [selected, select] = React.useState("");
  const engine = engines.find((e) => e === selected) ?? engines[0];
  if (!samples.length) return <p>No layout review attached.</p>;
  const reach = (variants: { stories: string[] }[]) => {
    const n = new Set(variants.flatMap((v) => v.stories)).size;
    return n === 1 ? "1 story" : number(n) + " stories";
  };
  return (
    <>
      <p className="health-note">
        Initial frames before interactions, in light mode with reduced motion. Compare rows at the
        same width. Padding lists the inline start and end in pixels. A component may intentionally
        resize or contain another surface.
      </p>
      {engine && engines.length > 1 && (
        <Options choices={engines} value={engine} onChange={select} />
      )}
      {samples
        .filter((s) => s.engine === engine)
        .map((s) => {
          const refs = (ids: string[]) =>
            ids.map((id) => {
              const story = byId.get(s.book + "/" + id);
              return story ? (
                <StoryRef key={id} book={book} story={story} />
              ) : (
                <code key={id}>{id}</code>
              );
            });
          const problems = [
            ["Skipped stories", s.skipped],
            ["Stories with page errors", s.pageErrors],
            ["Stories with browser setup errors", s.setupErrors],
          ] as const;
          const groups = s.groups.filter((g) =>
            matches(
              query,
              [
                g.label,
                g.kind,
                ...g.variants.flatMap((v) => [
                  v.detail,
                  ...v.stories.map((id) => {
                    const story = byId.get(s.book + "/" + id);
                    return [id, story?.name, story?.title, story?.path].join(" ");
                  }),
                ]),
              ].join(" "),
            ),
          );
          return (
            <section key={s.book + "/" + s.engine}>
              <h3>
                {bookName[s.book]} · {s.engine} · {s.viewport.width} × {s.viewport.height}
              </h3>
              <p className="health-note">
                {s.revision !== data.revision && <strong>Earlier build · </strong>}
                {number(s.checked)} stories inspected · {number(s.skipped.length)} skipped ·{" "}
                {number(s.known)} known pairs excluded · {number(s.unreadableStylesheets)}{" "}
                unreadable stylesheets · {date(s.capturedAt)}
              </p>
              {problems.map(([title, ids]) => {
                const matching = ids.filter((id) => {
                  const story = byId.get(s.book + "/" + id);
                  return matches(query, [id, story?.name, story?.title, story?.path].join(" "));
                });
                return (
                  matching.length > 0 && (
                    <details key={title}>
                      <summary>
                        {title} ({number(matching.length)})
                      </summary>
                      {refs(matching)}
                    </details>
                  )
                );
              })}
              <Rows
                rows={groups}
                identify={(g) => g.kind + " " + g.label + " " + g.variants[0]?.detail}
                render={(g) => (
                  <details>
                    <summary>
                      <span>
                        <code>{g.label}</code>
                        <small>
                          {g.kind} · {reach(g.variants)}
                        </small>
                      </span>
                    </summary>
                    {g.variants.map((v, i) => (
                      <div key={i}>
                        <p>{v.detail}</p>
                        {refs(v.stories)}
                      </div>
                    ))}
                  </details>
                )}
              />
            </section>
          );
        })}
    </>
  );
}
