import { isCount, isMember, isRecord, isStringList, records } from "../json.ts";

const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;

export function validCalibration(value: unknown) {
  if (
    !isRecord(value) ||
    !isMember(["Complete", "Failed", "Incomplete", "Unmeasured", "Older build"], value.status) ||
    !(value.command === undefined || text(value.command)) ||
    !isRecord(value.excluded) ||
    !isCount(value.excluded.overlap) ||
    !isCount(value.excluded.structural) ||
    !records(value.controls) ||
    !value.controls.length ||
    !records(value.pairs)
  )
    return false;
  let browsers: string[] | undefined;
  return [...value.controls, ...value.pairs].every((row) => {
    if (
      ![row.book, row.storyId, row.surface, row.expected, row.label, row.id].every(text) ||
      !isMember(["valid", "defect", "distinct", "shared", "competing", "mixed"], row.kind) ||
      !records(row.results) ||
      !row.results.every(
        (result) =>
          text(result.browser) &&
          text(result.detail) &&
          isMember(
            [
              "allowed",
              "caught",
              "missed",
              "false-alarm",
              "wrong-reason",
              "inconclusive",
              "masked",
              "order-dependent",
              "repair-failed",
            ],
            result.verdict,
          ),
      )
    )
      return false;
    const names = row.results.map((result) => result.browser);
    if (!isStringList(names)) return false;
    browsers ??= names;
    return (
      (value.status !== "Complete" || names.length > 0) &&
      browsers.length === names.length &&
      names.every((name, i) => browsers?.[i] === name)
    );
  });
}

export function validComparison(value: unknown) {
  if (
    !isRecord(value) ||
    !isMember(["Complete", "Incomplete", "Unmeasured", "Older build"], value.status) ||
    ![value.book, value.engine, value.theme].every(text) ||
    !(value.command === undefined || text(value.command))
  )
    return false;
  if (value.retried !== undefined && !isCount(value.retried)) return false;
  const data = value.summary;
  if (value.status !== "Complete") return data === undefined;
  if (
    !isRecord(data) ||
    !isCount(data.repeats) ||
    data.repeats < 2 ||
    !isCount(data.stories) ||
    data.stories < 2 ||
    data.pairs !== (data.stories * (data.stories - 1)) / 2 ||
    !isCount(data.unresolved) ||
    !isStringList(data.signals) ||
    !data.signals.length ||
    data.signals.length > 16
  )
    return false;
  const size = data.signals.length;
  const subset = (list: unknown) =>
    Array.isArray(list) &&
    new Set(list).size === list.length &&
    list.every((i) => isCount(i) && i < size);
  return (
    records(data.profiles) &&
    data.profiles.length === data.stories &&
    data.profiles.every(
      (p) =>
        text(p.id) &&
        Array.isArray(p.values) &&
        p.values.length === size &&
        p.values.every(isCount),
    ) &&
    Array.isArray(data.variable) &&
    data.variable.length === size &&
    data.variable.every(isStringList) &&
    Array.isArray(data.minimal) &&
    data.minimal.every(subset) &&
    records(data.groups) &&
    data.groups.every(
      (row) =>
        isCount(row.count) &&
        row.count > 0 &&
        subset(row.indices) &&
        isStringList(row.example) &&
        row.example.length === 2,
    ) &&
    data.groups.reduce((n, g) => n + Number(g.count), 0) === data.pairs
  );
}
