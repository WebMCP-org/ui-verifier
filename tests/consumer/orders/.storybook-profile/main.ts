import { withHealth } from "../storybook-health.ts";
import type { UserConfig } from "vite";
import { profiles } from "../profile-plan.ts";
import { profileHealth } from "../screen-health.ts";

export default {
  framework: "@storybook/react-vite",
  stories: ["../profile.stories.tsx", "../Health.mdx"],
  addons: [
    "@storybook/addon-docs",
    { name: "@mcp-b/ui-verifier/storybook", options: { targets: profiles } },
  ],
  viteFinal(config: UserConfig) {
    // Add the exact match after the renderer has registered its React aliases.
    // A plain resolve.alias entry gets shadowed by Storybook's react-dom rule.
    return withHealth(config, profileHealth, {
      name: "orders:profile",
      apply: "build",
      config: () => ({
        resolve: {
          alias: [{ find: /^react-dom\/client$/, replacement: "react-dom/profiling" }],
        },
      }),
    });
  },
  core: { disableTelemetry: true },
};
