import { healthPlugin } from "@mcp-b/ui-verifier/health/plugin";
import type { UserConfig } from "vite";
import { screenHealth } from "../screen-health.ts";
import { targets } from "../screen-plan.ts";

const native = process.env.ORDERS_NATIVE_URL;

export default {
  framework: "@storybook/web-components-vite",
  stories: ["../screen.stories.ts", "../Health.mdx"],
  addons: ["@storybook/addon-docs", { name: "@mcp-b/ui-verifier/storybook", options: { targets } }],
  viteFinal(config: UserConfig) {
    return {
      ...config,
      plugins: [...(config.plugins ?? []), healthPlugin(screenHealth)],
    };
  },
  ...(native && { refs: { stock: { title: "Stock", url: native } } }),
  core: { disableTelemetry: true },
};
