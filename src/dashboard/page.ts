import { isRecord } from "../json.ts";

/** Read the document created by buildHealthPage in a standalone browser entry. */
export function readHealthPage() {
  const root = document.getElementById("health-root");
  const block = document.getElementById("health-data");
  if (!root || !block) throw new Error("Missing saved health page.");
  const data: unknown = JSON.parse(block.textContent);
  if (!isRecord(data) || typeof data.report !== "string" || !isRecord(data.context))
    throw new Error("Invalid saved health page.");
  const context: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(data.context)) {
    if (typeof value !== "string") throw new Error("Invalid snapshot metadata.");
    context[key] = value;
  }
  return { root, file: new Blob([data.report], { type: "application/json" }), context };
}
