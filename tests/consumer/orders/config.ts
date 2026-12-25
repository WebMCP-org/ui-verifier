import checkout from "./policy.ts";
import { readFileSync } from "node:fs";
import { recommended } from "@mcp-b/ui-verifier";
import { checkMarkup } from "@mcp-b/ui-verifier/docs/markup";
import { tokenNames } from "@mcp-b/ui-verifier/html";
import { readManifests } from "@mcp-b/ui-verifier/manifest";
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { healthPlugin } from "@mcp-b/ui-verifier/health/plugin";
import type { UserConfig } from "vite";
import { fixed, stale } from "./counter.ts";

function orderHealth(native: boolean) {
  const source = (path: string) => ({ path, owner: "checkout", text: readFileSync(path, "utf8") });
  const tokens = source("tokens.css");
  const files = [
    tokens,
    source("order.css"),
    ...(native ? [source("native.stories.ts")] : [source("react.stories.tsx"), source("Cart.tsx")]),
  ];
  const checkout = native && {
    example: source("checkout.html"),
    manifest: source("custom-elements.json"),
  };
  if (checkout) files.push(checkout.example, checkout.manifest);
  const report = collectHealth({
    books: ["shop"],
    files,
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
  if (checkout) {
    report.markup = checkMarkup([{ ...checkout.example, format: "html" }], {
      contracts: readManifests([checkout.manifest.text]),
      tokens: tokenNames(tokens.text),
      stories: report.inventory.stories,
    });
  }
  return report;
}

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
        plugins: [...(config.plugins ?? []), healthPlugin(() => orderHealth(native))],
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
