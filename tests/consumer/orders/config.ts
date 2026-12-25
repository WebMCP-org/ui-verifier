import checkout from "./policy.ts";
import { readFileSync } from "node:fs";
import { recommended } from "@mcp-b/ui-verifier";
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { healthPlugin } from "@mcp-b/ui-verifier/health/plugin";
import type { UserConfig } from "vite";
import { fixed, stale } from "./counter.ts";

export function orders(renderer: "native" | "react") {
  const native = renderer === "native";
  const shadow = {
    host: "order-quantity",
    slots: ["help"],
    event: { trigger: "#review", name: "order-review" },
  };
  const composition = native
    ? []
    : [
        {
          file: "Cart.tsx",
          contract: {
            id: "checkout",
            version: "1",
            component: "Cart",
            parts: [
              { part: "form" },
              { part: "fieldset", owner: "form" },
              { part: "legend", owner: "fieldset" },
            ],
          },
        },
      ];
  const renderedComposition = [
    {
      id: "order-controls",
      version: "1",
      selectors: {
        form: "form",
        counter: native ? "order-quantity" : "fieldset",
        quantity: 'input[type="text"]',
        help: '[slot="help"]',
      },
      parts: [
        { part: "form" },
        { part: "counter", owner: "form" },
        { part: "quantity", owner: "counter" },
        ...(native ? [{ part: "help", owner: "counter", slot: "help" }] : []),
      ],
      openRoots: native ? ["counter"] : [],
    },
  ];
  const quantity = {
    form: "form",
    name: "quantity",
    input: 'input[type="text"]',
    increment: "#increase",
    decrement: "#decrease",
    ...(native && { host: "order-quantity" }),
  };
  return {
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
        name: "@mcp-b/ui-verifier/storybook",
        options: {
          manifests: native ? ["custom-elements.json"] : [],
          preset: {
            name: "orders",
            version: "1.0.0",
            extends: [native ? checkout : recommended],
            rules: { FC01: { targets: ["order--original", "order--repaired"] } },
          },
          targets: {
            "order--original": {
              quantity,
              composition,
              renderedComposition,
              ...(native && { model: stale, shadow }),
            },
            "order--repaired": {
              quantity,
              composition,
              renderedComposition,
              ...(native && { model: fixed, shadow }),
            },
          },
        },
      },
    ],
  };
}
