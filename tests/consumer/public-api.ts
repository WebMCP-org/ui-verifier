import { createElement } from "react";
import type { Options } from "@mcp-b/ui-verifier/storybook";
import { collectHealth, healthPlugin, layoutInventory } from "@mcp-b/ui-verifier/storybook/health";
import { HealthDashboard } from "@mcp-b/ui-verifier/storybook/dashboard";
import "@mcp-b/ui-verifier/storybook/canvas.css";
import "@mcp-b/ui-verifier/storybook/health.css";
import {
  checkStyleSupport,
  runBrowserMatrix,
  type BrowserSuite,
} from "@mcp-b/ui-verifier/storybook/testing";
import {
  auditElements,
  auditStorybook,
  sourceStoryDocs,
  compareInventories,
  checkMarkup,
} from "@mcp-b/ui-verifier/storybook/docs";
import {
  previewPreferences,
  managerConfig,
  storyWidth,
} from "@mcp-b/ui-verifier/storybook/workbench";
import {
  checkBaseline,
  compareBaseline,
  requiredCases,
  summarize,
} from "@mcp-b/ui-verifier/storybook/quality";
import { runShard } from "@mcp-b/ui-verifier/storybook/shards";

const options = { manifests: ["custom-elements.json"] } satisfies Options;
const ui = createElement(HealthDashboard, { book: "shop", options: { books: { shop: "Orders" } } });
const settings = previewPreferences({ presets: ["a", "b"] });
settings.apply(settings.initialGlobals, document.documentElement);
managerConfig({ landing: "health--docs" });
storyWidth("24rem");
checkMarkup([{ path: "doc.html", format: "html", text: "<div></div>" }], { contracts: [] });
sourceStoryDocs({ packageName: "shop", subpaths: ["controls/"] });
const suites: BrowserSuite[] = [];
void [
  auditElements,
  auditStorybook,
  runBrowserMatrix,
  checkStyleSupport,
  suites,
  runShard,
  checkBaseline,
  compareBaseline,
  requiredCases,
  summarize,
  compareInventories,
  healthPlugin,
  layoutInventory,
  collectHealth,
  ui,
  options,
];

import { scanRendered, type RenderedOptions } from "@mcp-b/ui-verifier/storybook/rendered";
const review: RenderedOptions = { slots: ["list"] };
void scanRendered(review);
