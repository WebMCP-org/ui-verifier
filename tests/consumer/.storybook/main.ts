import { readFileSync } from "node:fs";
import { recommended } from "@mcp-b/ui-verifier";
import { collectHealth, healthPlugin } from "@mcp-b/ui-verifier/storybook/health";
import type { UserConfig } from "vite";
import { fixed, stale } from "../counter.ts";

const native = process.env.RENDERER === "native";
const shadow = {
  host: "order-quantity",
  slots: ["help"],
  event: { trigger: "#review", name: "order-review" },
};
const quantity = {
  form: "form",
  name: "quantity",
  input: 'input[type="text"]',
  increment: "#increase",
  decrement: "#decrease",
  ...(native && { host: "order-quantity" }),
};
export default {
  framework: native ? "@storybook/web-components-vite" : "@storybook/react-vite",
  stories: [native ? "../native.stories.ts" : "../react.stories.tsx", "../Health.mdx"],
  viteFinal(config: UserConfig) {
    return {
      ...config,
      plugins: [
        ...(config.plugins ?? []),
        healthPlugin(() => {
          const paths = [
            ...(native ? ["native.stories.ts"] : ["react.stories.tsx", "Cart.tsx"]),
            "tokens.css",
            "order.css",
          ];
          return collectHealth({
            books: ["shop"],
            files: paths.map((path) => ({
              path,
              owner: "checkout",
              text: readFileSync(path, "utf8"),
            })),
            storyBook: (file) => (file.path.includes(".stories.") ? "shop" : undefined),
            styles: {
              tokenPrefix: "--orders-",
              role: (file) =>
                file.path === "tokens.css"
                  ? "tokens"
                  : file.path.endsWith(".css")
                    ? "component"
                    : undefined,
            },
          });
        }),
      ],
    };
  },
  core: { disableTelemetry: true },
  addons: [
    "@storybook/addon-docs",
    {
      name: native ? "@mcp-b/ui-verifier/sigvelo/storybook" : "@mcp-b/ui-verifier/storybook",
      options: {
        manifests: native ? ["custom-elements.json"] : [],
        preset: {
          name: "orders",
          version: "1.0.0",
          extends: native ? [] : [recommended],
          rules: { FC01: { targets: ["order--original", "order--repaired"] } },
        },
        targets: {
          "order--original": { quantity, ...(native && { model: stale, shadow }) },
          "order--repaired": { quantity, ...(native && { model: fixed, shadow }) },
        },
      },
    },
  ],
};
