import { healthPlugin } from "@mcp-b/ui-verifier/health/plugin";
import { mergeConfig, type Plugin, type UserConfig } from "vite";

export function withHealth(
  config: UserConfig,
  load: Parameters<typeof healthPlugin>[0],
  ...plugins: Plugin[]
): UserConfig {
  return mergeConfig(config, {
    // Health.mdx may be the first page opened. Avoid a mid-render reload
    // when Vite discovers the dashboard after Storybook has loaded React.
    optimizeDeps: { include: ["@mcp-b/ui-verifier/dashboard"] },
    plugins: [healthPlugin(load), ...plugins],
  });
}
