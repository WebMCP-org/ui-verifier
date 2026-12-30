import type { BrowserContext } from "playwright";
import type { Report } from "../policy/report.ts";
import { isPreviewRequest } from "./preview-server.ts";

/** Keep only browser resource categories. Even a URL path can contain customer data. */
export class BlockedRequests {
  count = 0;
  private readonly types = new Set<string>();

  add(type: string) {
    this.count++;
    this.types.add(type);
  }

  fields(): Report["environment"] {
    return {
      blockedRequests: this.count,
      ...(this.count && { blockedResourceTypes: [...this.types].sort().join(", ") }),
    };
  }
}

export async function restrictHTTP(
  context: BrowserContext,
  origin: string,
  blocked: (type: string) => void,
) {
  await context.route("**/*", (route) => {
    const request = route.request();
    if (isPreviewRequest(request.url(), origin)) return route.continue();
    blocked(request.resourceType());
    return route.abort();
  });
}

export function requestWarnings(reports: readonly Report[]) {
  const affected = reports.filter((run) => run.environment.blockedRequests);
  if (!affected.length) return [];
  const limit = 5;
  const messages = affected.slice(0, limit).map(({ storyId, environment, findings }) => {
    const { blockedRequests: count, blockedResourceTypes: types } = environment;
    const controls = findings.flatMap((f) =>
      f.ruleId === "AX07" && f.coverage?.position && f.witness?.blockedRequests
        ? [f.coverage.position]
        : [],
    );
    const positions = controls.slice(0, limit).join(", ") + (controls.length > limit ? "…" : "");
    const during = positions
      ? ` · check control${controls.length === 1 ? "" : "s"} ${positions}`
      : "";
    return `${storyId} · ${count} blocked request${count === 1 ? "" : "s"} (${types})${during}`;
  });
  if (affected.length > limit)
    messages.push(`… showing ${limit} of ${affected.length} affected stories`);
  messages.push(
    "Check the fixture and assert the expected UI. Blocked requests are advisory. Use --json for all counts.",
  );
  return messages;
}
