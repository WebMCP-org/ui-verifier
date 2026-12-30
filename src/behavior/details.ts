import { isRecord, records } from "../json.ts";
import type { Finding } from "../policy/report.ts";
import { named, snapshotVisits, type Visit } from "./visits.ts";
export type { Visit } from "./visits.ts";

export const detailContract = { id: "screen/current-details", version: "1.0.0" } as const;

export type DetailEvent =
  | ({ type: "open" } & Visit)
  | { type: "reply" | "cancel"; request: string };

export interface DetailPlan {
  events: readonly DetailEvent[];
}

export interface DetailObservation {
  /** The host observed this request, delivery or cancellation at its own boundary. */
  event?: DetailEvent;
  /** Record identified by the current heading or route. */
  selected?: string;
  /** Identify the source of the rendered value. null means a confirmed pending state. */
  detail?: string | null;
}

/** Enumerate successful reply schedules lazily, preserving the user's open
 * order. A reply is possible only after its own request. */
export function detailSchedules(input: readonly Visit[]): Generator<DetailEvent[]> {
  const visits = snapshotVisits(input);
  function* next(
    index: number,
    pending: string[],
    events: DetailEvent[],
  ): Generator<DetailEvent[]> {
    const visit = visits[index];
    if (!visit && !pending.length) yield events.map((event) => ({ ...event }));
    if (visit) {
      const { record, request } = visit;
      yield* next(index + 1, [...pending, request], [...events, { type: "open", record, request }]);
    }
    for (const request of pending)
      yield* next(
        index,
        pending.filter((id) => id !== request),
        [...events, { type: "reply", request }],
      );
  }
  return next(0, [], []);
}

function validate(events: readonly DetailEvent[]) {
  const seen = new Set<string>();
  const pending = new Set<string>();
  let selected: string | undefined;
  if (!records(events) || !events.length) return false;
  for (const event of events) {
    if (!named(event.request)) return false;
    if (event.type === "open") {
      if (!named(event.record) || seen.has(event.request)) return false;
      seen.add(event.request);
      selected = event.request;
      pending.add(selected);
    } else if (event.type === "reply" || event.type === "cancel") {
      if (!pending.delete(event.request) || (event.type === "cancel" && selected === event.request))
        return false;
    } else return false;
  }
  return !pending.size;
}

/** Only named fixture identifiers are eligible to cross the Storybook channel. */
export function detailObservations(plan: DetailPlan, raw: unknown): DetailObservation[] {
  if (!Array.isArray(raw) || !validate(plan?.events)) return [];
  const visits = plan.events.filter((event) => event.type === "open");
  const records = new Set(visits.map((v) => v.record));
  const requests = new Set(visits.map((v) => v.request));
  return Array.from(raw, (row: unknown, index) => {
    if (!isRecord(row)) return {};
    const { event, selected, detail } = row;
    const expected = plan.events[index];
    if (
      !expected ||
      !isRecord(event) ||
      expected.type !== event.type ||
      expected.request !== event.request
    )
      return {};
    if (expected.type === "open" && expected.record !== event.record) return {};
    return {
      event:
        expected.type === "open"
          ? { type: "open", request: expected.request, record: expected.record }
          : { type: expected.type, request: expected.request },
      selected: typeof selected === "string" && records.has(selected) ? selected : undefined,
      detail:
        detail === null || (typeof detail === "string" && requests.has(detail))
          ? detail
          : undefined,
    };
  });
}

/** A fresh selection clears the old detail. Confirm each change before the
 * next event, since a later correct response can conceal a transient mix-up. */
export function checkDetails(
  subject: string,
  plan: DetailPlan,
  observations: readonly DetailObservation[],
  method: "browser" | "bounded" = "bounded",
): Finding {
  const steps: string[] = [];
  const base = {
    ruleId: "AS03",
    contract: detailContract,
    subject,
    method,
    steps,
    scope: "selected record and visible detail after each cold load event",
    assumptions: [
      "Each open starts a new request and shows a pending state. Distinct fixture values identify the reply that supplied the visible detail.",
      "The host confirms one event at a time and observes the settled view before the next event.",
    ],
  };
  if (!validate(plan?.events))
    return {
      ...base,
      outcome: "error",
      summary:
        "Give each open a unique request and settle it once. Only an earlier request can be cancelled.",
    };
  if (!Array.isArray(observations) || observations.length > plan.events.length)
    return {
      ...base,
      outcome: "error",
      summary: "Expected at most one observation per planned event.",
    };
  const rows = detailObservations(plan, observations);
  let current: Visit | undefined;
  let visible: string | null = null;
  for (const [index, event] of plan.events.entries()) {
    if (event.type === "open") {
      current = event;
      visible = null;
      steps.push("Open " + event.record + " (" + event.request + ")");
    } else {
      if (event.type === "reply" && event.request === current?.request) visible = event.request;
      steps.push((event.type === "reply" ? "Deliver " : "Cancel ") + event.request);
    }
    const row = rows[index];
    const coverage = { checkpoint: index + 1, planned: plan.events.length };
    if (
      !current ||
      !row?.event ||
      !row.selected ||
      (row.selected === current.record && row.detail === undefined)
    )
      return {
        ...base,
        coverage,
        outcome: "unknown",
        summary: "The request or visible detail could not be identified.",
        reason:
          "Observe the event, the selected record and the source of the displayed value. Use null only for a confirmed pending state.",
      };
    const match = row.selected === current.record;
    if (!match || row.detail !== visible)
      return {
        ...base,
        coverage,
        outcome: "fail",
        summary: !match
          ? "The selection changed unexpectedly."
          : row.detail === null
            ? "The current detail is missing."
            : "The visible detail belongs to a different request.",
        expected: !match ? current.record : (visible ?? "pending"),
        observed: !match ? row.selected : (row.detail ?? "pending"),
        reason:
          "Check which request may update the current view, including a return visit to the same record.",
        witness: {
          checkpoint: index + 1,
          selected: row.selected,
          current: current.request,
          detail: row.detail,
        },
      };
  }
  return {
    ...base,
    outcome: "pass",
    summary: "The selected record kept the correct detail at every checkpoint.",
    coverage: { checkpoints: steps.length },
  };
}
