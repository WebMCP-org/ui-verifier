import { fileURLToPath } from "node:url";
import { expiryWarnings } from "../policy/exceptions.ts";
import { collect, type Options } from "./inputs.ts";
import type { UserConfig } from "vite";

const entry = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export const managerEntries = (entries: string[] = []) => [...entries, entry("./manager.js")];
export const previewAnnotations = (entries: string[] = []) => [...entries, entry("./preview.js")];

export function viteFinal(config: UserConfig, options: Options): UserConfig {
  const id = "virtual:ui-verifier/inputs";
  const files = new Set<string>();
  let constraints:
    | {
        policy: ReturnType<typeof collect>["defaults"];
        stories: string[];
        elements: Record<string, string[]>;
      }
    | undefined;
  return {
    ...config,
    plugins: [
      ...(config.plugins ?? []),
      {
        name: "ui-verifier",
        resolveId(input) {
          if (input === id) return "\0" + id;
        },
        load(input) {
          if (input !== "\0" + id) return;
          const data = collect(options, config.root ?? process.cwd(), (file) => {
            this.addWatchFile(file);
            files.add(file);
          });
          const warnings = new Set(expiryWarnings(data.defaults.policy));
          for (const { overrides } of Object.values(data.targets)) {
            if (overrides)
              for (const message of expiryWarnings(overrides.policy)) warnings.add(message);
          }
          for (const message of warnings) this.warn(message);
          const promised = new Set(Object.keys(data.targets));
          for (const rule of Object.values(data.defaults.policy.rules)) {
            if (rule.severity !== "off") {
              for (const id of rule.targets ?? []) if (id !== "*") promised.add(id);
            }
          }
          constraints = {
            policy: data.defaults,
            stories: [...promised].sort(),
            elements: Object.fromEntries(data.contracts.map(({ tag, slots }) => [tag, slots])),
          };
          return "export default " + JSON.stringify(data);
        },
        generateBundle() {
          if (!constraints)
            throw new Error(
              'UI Verifier has no preview. In a CSF 4 project import uiVerifier from "@mcp-b/ui-verifier/storybook/addon" and register uiVerifier() in definePreview({ addons }).',
            );
          this.emitFile({
            type: "asset",
            fileName: "ui-verifier.json",
            source: JSON.stringify({ schemaVersion: 1, ...constraints }),
          });
        },
        handleHotUpdate({ file, server }) {
          if (!files.has(file)) return;
          const inputs = server.moduleGraph.getModuleById("\0" + id);
          if (inputs) server.moduleGraph.invalidateModule(inputs);
          server.ws.send({ type: "full-reload" });
          return [];
        },
      },
    ],
  };
}
