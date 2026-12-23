import { pathToFileURL } from "node:url";
import { recommended } from "./recommended.ts";
import { createHash } from "node:crypto";
import { relative, resolve, sep } from "node:path";
import { resolvePolicy, type Preset } from "./policy.ts";

export function revision(content: string) {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

export function policyInput(preset: Preset) {
  const policy = resolvePolicy(preset);
  return { policy, revision: revision(JSON.stringify(policy)) };
}

export function normalize(path: string) {
  return relative(process.cwd(), resolve(path)).split(sep).join("/") || ".";
}

export async function choosePreset(value?: string): Promise<Preset> {
  if (!value || value === "recommended") return recommended;
  if (value === "sigvelo") return (await import("./sigvelo.ts")).default;
  // Only an explicit, trusted config path is imported. Inputs and manifests are always parsed as data.
  return (await import(pathToFileURL(resolve(value)).href)).default;
}
