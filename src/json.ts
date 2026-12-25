/** Narrow parsed JSON before inspecting fields. An array is never a keyed inventory. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A sparse array has missing evidence even when Array.every skips the hole. */
function listOf<T>(value: unknown, matches: (item: unknown) => item is T): value is T[] {
  if (!Array.isArray(value)) return false;
  for (const item of value) if (!matches(item)) return false;
  return true;
}

export function isStringList(value: unknown): value is string[] {
  return listOf(value, (entry) => typeof entry === "string");
}

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isMember<T extends string>(choices: readonly T[], value: unknown): value is T {
  return choices.some((choice) => choice === value);
}

export function records(value: unknown): value is Record<string, unknown>[] {
  return listOf(value, isRecord);
}
