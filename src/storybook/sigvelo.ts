import type { UserConfig } from "vite";
import sigvelo from "../sigvelo.ts";
import { viteFinal as install } from "./preset.ts";
import type { Options } from "./inputs.ts";

export { managerEntries, previewAnnotations } from "./preset.ts";

/** Keep the organization's locked settings in the chain when a consumer supplies a local preset. */
export function viteFinal(config: UserConfig, options: Options) {
  const app = options.preset;
  const preset = app ? { ...app, extends: [sigvelo, ...(app.extends ?? [])] } : sigvelo;
  return install(config, { ...options, preset });
}
