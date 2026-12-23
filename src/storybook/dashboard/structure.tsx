import * as React from "react";
import { type Inspect, Rows, StoryRef, date, matches, number, useSettings } from "./common.tsx";

export function StructureSummary({ data }: Pick<Inspect, "data">) {
  const current = data.verification.structure.filter((s) => s.revision === data.revision);
  if (!current.length) return null;
  const groups = current.flatMap((s) => s.groups);
  const count = (kind: string) => number(groups.filter((g) => g.kind === kind).length);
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
      {samples.map((s) => {
        const refs = (ids: string[]) =>
          ids.map((id) => {
            const story = byId.get(s.book + "/" + id);
            return story ? (
              <StoryRef key={id} book={book} story={story} />
            ) : (
              <code key={id}>{id}</code>
            );
          });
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
          <section key={s.book}>
            <h3>
              {bookName[s.book]} · {s.viewport.width} × {s.viewport.height}
            </h3>
            <p className="health-note">
              {s.revision !== data.revision && <strong>Earlier build · </strong>}
              {number(s.checked)} stories inspected · {number(s.skipped.length)} skipped ·{" "}
              {number(s.known)} known pairs excluded · {number(s.unreadableStylesheets)} unreadable
              stylesheets · {date(s.capturedAt)}
            </p>
            {s.skipped.length > 0 && (
              <details>
                <summary>Skipped stories</summary>
                {refs(s.skipped)}
              </details>
            )}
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
