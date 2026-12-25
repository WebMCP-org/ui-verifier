import type { Finding } from "../policy/report.ts";

/** The fixture performs one accepted edit per name. The policy supplies the
 * expected entries and ordered event names independently of the component. */
type Streams = readonly (readonly string[])[];
export interface CommitTarget {
  form: string;
  streams: Streams;
  fields: Record<
    string,
    {
      entries: readonly (string | { file: string })[];
      streams?: Streams;
    }
  >;
}

interface Snapshot {
  name: string;
  entries: number;
  matches: boolean;
}

function eventNames(streams: Streams) {
  const names = streams.flat();
  if (
    !streams.length ||
    streams.some((channel) => !channel.length) ||
    names.some((name) => !name.trim()) ||
    new Set(names).size !== names.length
  ) {
    throw new Error("Declare nonempty event streams with distinct names.");
  }
  return names;
}

export function commitEvidence(
  subject: string,
  streams: Streams,
  result?: { events: Snapshot[]; settled: boolean },
): Finding[] {
  const names = eventNames(streams);
  const base = {
    subject,
    method: "browser",
    scope: "one declared form edit",
    assumptions: [
      "One edit per field in the story. Each channel is observed at the form's ancestor.",
    ],
    steps: [
      "Play the fixture",
      "Read FormData synchronously for each event",
      "Compare with the settled form",
    ],
  } as const;
  const unavailable = (ruleId: string, reason: string): Finding => ({
    ...base,
    ruleId,
    outcome: "unknown",
    summary: "The form edit was not fully observed.",
    reason,
  });
  if (!result)
    return ["EV02", "EV04", "FC01"].map((id) =>
      unavailable(id, "Run the play function with a unique, named form control."),
    );
  const { events, settled } = result;
  const received = events.map((e) => e.name);
  const once = names.every((name) => received.filter((n) => n === name).length === 1);
  const ordered = streams.every((channel) =>
    channel.every((name, i) => {
      const previous = channel[i - 1];
      return previous === undefined || received.indexOf(name) > received.indexOf(previous);
    }),
  );
  const first = events.find((e) => !e.matches);
  const trace = {
    expected: streams.map((s) => s.join(" → ")).join(" / "),
    observed: received.join(" → ") || "No events",
  };
  return [
    {
      ...base,
      ...trace,
      ruleId: "EV02",
      outcome: once ? "pass" : "fail",
      summary: once
        ? "Each declared event arrived once."
        : "An expected event was missing or repeated.",
    },
    once
      ? {
          ...base,
          ...trace,
          ruleId: "EV04",
          outcome: ordered ? "pass" : "fail",
          summary: ordered
            ? "The event order matched each channel."
            : "The control committed events out of order.",
        }
      : unavailable("EV04", "Resolve the missing or repeated event before comparing order."),
    !events.length
      ? unavailable("FC01", "No event exposed a synchronous observation.")
      : {
          ...base,
          ruleId: "FC01",
          outcome: first || !settled ? "fail" : "pass",
          summary: first
            ? "A listener received the previous or wrong form entry."
            : !settled
              ? "The form did not retain the expected entry."
              : "The synchronous and settled entries match the fixture.",
          coverage: { synchronous: events.length, settled: 1 },
          ...(first || !settled
            ? {
                expected: "The declared entries during every event and after the edit.",
                observed: first
                  ? "Mismatch during " + first.name + " (" + first.entries + " entries)"
                  : "Mismatch after the edit",
                witness: { first, settled },
              }
            : {}),
        },
  ];
}

export function validateCommits(target: CommitTarget) {
  if (!target.form.trim()) throw new Error("Declare a form selector.");
  const fields = Object.entries(target.fields);
  if (!fields.length) throw new Error("Declare at least one edited field.");
  for (const [name, field] of fields) {
    if (!name.trim()) throw new Error("Declare an edited field name.");
    eventNames(field.streams ?? target.streams);
    if (
      !Array.isArray(field.entries) ||
      field.entries.some((value) => typeof value !== "string" && typeof value?.file !== "string")
    )
      throw new Error("Specify the expected strings or files for " + name + ".");
  }
}

/** Observe only fixtures explicitly selected by the preset. Discard actual
 * field values, file names and event payloads at the observation boundary. */
export function observeCommits(root: Document, target: CommitTarget) {
  validateCommits(target);
  const controller = new AbortController();
  const fields = new Map(
    Object.entries(target.fields).map(([name, field]) => {
      const events: Snapshot[] = [];
      return [name, { ...field, events }] as const;
    }),
  );
  const listeners = new Set<string>();
  for (const field of fields.values()) {
    for (const event of (field.streams ?? target.streams).flat()) listeners.add(event);
  }
  function read(name: string, event?: Event) {
    const forms = root.querySelectorAll<HTMLFormElement>(target.form);
    const form = forms[0];
    if (forms.length !== 1 || !(form instanceof HTMLFormElement)) return;
    const control = form.elements.namedItem(name);
    if (
      !(control instanceof HTMLElement) ||
      control.getAttribute("name") !== name ||
      (event && event.target !== control)
    )
      return;
    const entries = new FormData(form).getAll(name);
    const field = fields.get(name);
    if (!field) return;
    const expected = field.entries;
    const matches =
      entries.length === expected.length &&
      expected.every((item, i) => {
        const value = entries[i];
        return typeof item === "string"
          ? item === value
          : value instanceof File && value.name === item.file;
      });
    return { matches, entries: entries.length };
  }
  for (const type of listeners) {
    root.addEventListener(
      type,
      (event) => {
        if (!(event.target instanceof HTMLElement)) return;
        const name = event.target.getAttribute("name");
        if (!name) return;
        const field = fields.get(name);
        if (!field) return;
        const streams = field.streams ?? target.streams;
        if (!streams.some((channel) => channel.includes(type))) return;
        const entry = read(name, event);
        if (entry) field.events.push({ name: type, ...entry });
      },
      { signal: controller.signal },
    );
  }
  const stop = () => controller.abort();
  return {
    stop,
    finish(played: boolean) {
      stop();
      return [...fields].flatMap(([name, field]) => {
        const final = played ? read(name) : undefined;
        return commitEvidence(
          name,
          field.streams ?? target.streams,
          final ? { events: field.events, settled: final.matches } : undefined,
        );
      });
    },
  };
}
