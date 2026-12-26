import * as React from "react";
import type { HealthReport as Health } from "../health/report.ts";
import {
  Filter,
  Options,
  Rows,
  Source,
  matches,
  number,
  shortFile,
  useSettings,
} from "./components.tsx";

type Token = Health["styles"]["tokens"][number];

export function tokenUsage(token: Token) {
  if (token.files > 0) return "direct";
  if (token.reachable) return "indirect";
  return token.aliasSources.length ? "definitions" : "unreferenced";
}

export function matchesToken(query: string, token: Token) {
  return (
    matches(query, token.name + " " + token.value + " " + token.path) ||
    token.paths.some((path) => matches(query, path)) ||
    token.aliasSources.some((source) => matches(query, source.name + " " + source.path))
  );
}

function TokenSummary({ token }: { token: Token }) {
  const status = {
    direct: number(token.uses) + (token.uses === 1 ? " direct reference" : " direct references"),
    indirect: "Used through another token",
    definitions: "Referenced only in token definitions",
    unreferenced: "No static references found",
  }[tokenUsage(token)];
  return (
    <>
      <span>
        <code>{token.name}</code>
        <small>{status}</small>
      </span>
      {token.files > 0 && (
        <strong>
          {number(token.files)} {token.files === 1 ? "file" : "files"}
        </strong>
      )}
    </>
  );
}

export function TokenDetails({
  token,
  summary,
}: {
  token: Token;
  /** Replace the summary content, keeping the native disclosure and its evidence. */
  summary?: React.ReactNode;
}) {
  return (
    <details>
      <summary>{summary ?? <TokenSummary token={token} />}</summary>
      <code>{token.value}</code>
      <Source path={token.path} line={token.line} />
      {token.paths.length > 0 && (
        <details>
          <summary>Direct consumers ({token.paths.length})</summary>
          {token.paths.map((path) => (
            <Source key={path} path={path} />
          ))}
        </details>
      )}
      {token.aliasSources.length > 0 && (
        <details open={token.aliasSources.length <= 3}>
          <summary>Definitions using this token ({token.aliasSources.length})</summary>
          {token.aliasSources.map((alias) => (
            <div className="health-ref" key={alias.name}>
              <code>{alias.name}</code>{" "}
              <small>{alias.reachable ? "Used by components" : "No component use found"}</small>
              <Source path={alias.path} line={alias.line} />
            </div>
          ))}
        </details>
      )}
    </details>
  );
}

export function Tokens({ data }: { data: Health }) {
  const { owner } = useSettings();
  const [query, set] = React.useState("");
  const [view, choose] = React.useState("Local");
  const { tokens, files, literals, sharedProperties, recipeProperties } = data.styles;
  const local = files.filter(
    (f) =>
      f.custom.length &&
      matches(query, f.path + " " + f.custom.map((c) => c.name + " " + c.value).join(" ")),
  );
  return (
    <>
      <h2>Shared and local styles</h2>
      <p>
        A token gives a name to a shared value such as a color or spacing. Start with a file and
        look for repeated values you can replace with an existing token.
      </p>
      <p>
        {recipeProperties.length} recipe properties and {sharedProperties.length} other cross-file
        names are counted separately. A local property is counted once per file. Shadow roots can
        reuse a name independently.
      </p>
      <div className="health-controls">
        <Filter label="Filter by property, value or file" query={query} set={set} />
        <Options
          choices={["Local", "Shared", "Unobserved", "Literals"]}
          value={view}
          onChange={choose}
        />
      </div>
      {view === "Local" ? (
        <Rows
          rows={local}
          identify={(f) => f.path}
          render={(file) => (
            <details>
              <summary>
                <span>
                  {shortFile(file.path)}
                  <small>
                    {owner(file.owner)} · {number(file.declarations)} declarations · {file.literals}{" "}
                    with literals
                  </small>
                </span>
                <strong>{file.custom.length} local</strong>
              </summary>
              <Source path={file.path} />
              <p className="health-note">
                {number(file.direct)} reference tokens · {number(file.recipes)} use recipe
                properties · {number(file.overrides)} override shared tokens ·{" "}
                {number(file.repeated)} in repeated blocks
              </p>
              {file.custom.map((c) => (
                <div key={c.name} className="health-declaration">
                  <code>{c.name}</code>
                  <code>{c.value}</code>
                  <small>line {c.line}</small>
                </div>
              ))}
            </details>
          )}
        />
      ) : view === "Literals" ? (
        <>
          <p className="health-note">
            Fixed lengths, colors, durations and numeric font weights.{" "}
            {number(
              literals.filter((l) => l.candidates.length).reduce((n, l) => n + l.hits.length, 0),
            )}{" "}
            declarations match a configured token family. Check the role and theme overrides before
            replacing a value.
          </p>
          <Rows
            rows={literals.filter((l) =>
              matches(
                query,
                [l.kind, l.value, ...l.candidates, ...l.hits.map((h) => h.path)].join(" "),
              ),
            )}
            identify={(l) => l.value}
            render={(l) => (
              <details>
                <summary>
                  <span>
                    <code>{l.value}</code>
                    <small>
                      {l.kind}
                      {l.candidates.length > 0 &&
                        " · same base value as " + l.candidates.join(", ")}
                    </small>
                  </span>
                  <strong>× {l.hits.length}</strong>
                </summary>
                {l.hits.map((hit, i) => (
                  <Source key={i} path={hit.path} line={hit.line} />
                ))}
              </details>
            )}
          />
        </>
      ) : (
        <>
          <p className="health-note">
            {view === "Unobserved"
              ? "No path from component styles or scripts was found. Check referring definitions, dynamic names and downstream apps before removing a token."
              : "Ranked by the number of files that reference each token directly. The first definition is shown. Themes and presets may override it."}
          </p>
          <Rows
            rows={tokens.filter(
              (t) => (view !== "Unobserved" || !t.reachable) && matchesToken(query, t),
            )}
            identify={(t) => t.name}
            render={(t) => <TokenDetails token={t} />}
          />
        </>
      )}
    </>
  );
}
