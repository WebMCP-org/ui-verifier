import { records } from "../json.ts";

/** A record can be opened several times. Each load has its own synthetic ID. */
export interface Visit {
  record: string;
  request: string;
}

export const named = (id: unknown) => typeof id === "string" && !!id.trim();

export function snapshotVisits(visits: readonly Visit[]): Visit[] {
  if (
    !records(visits) ||
    !visits.length ||
    visits.some((v) => !named(v.record) || !named(v.request)) ||
    new Set(visits.map((v) => v.request)).size !== visits.length
  )
    throw new Error("Declare nonempty visits with distinct request IDs.");
  return visits.map(({ record, request }) => ({ record, request }));
}
