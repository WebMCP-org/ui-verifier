import { isCount, records } from "../json.ts";
import type { ControlObservation, Failure } from "./calibration.ts";

export const named = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.trim() === value;

export function unique(rows: unknown, key: string) {
  return (
    records(rows) &&
    rows.every((row) => named(row[key])) &&
    new Set(rows.map((row) => row[key])).size === rows.length
  );
}

export function readChecks(
  required: ReadonlyMap<string, number>,
  checks: ControlObservation["checks"],
) {
  const observed: Failure[] = [];
  const incomplete = (reason: string) => ({ observed, reason });
  if (!unique(checks, "id") || checks.length !== required.size)
    return incomplete("Check inventory changed.");

  for (const check of checks) {
    const minimum = required.get(check.id);
    if (minimum === undefined || !isCount(check.coverage) || check.coverage < minimum)
      return incomplete("Check coverage changed for " + check.id);
    if (check.outcome === "fail" && named(check.code))
      observed.push({ id: check.id, code: check.code });
    else if (check.outcome !== "pass" || check.code !== undefined)
      return incomplete("No conclusive result for " + check.id);
  }

  return { observed, reason: undefined };
}

/** Order is irrelevant. Exact coverage matters during replay. */
export function signature(checks: ControlObservation["checks"]) {
  return JSON.stringify(
    checks
      .map(({ id, coverage, code }) => [id, coverage, code])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0)),
  );
}
