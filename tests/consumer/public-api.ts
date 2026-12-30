import { checkPressFocus, scanFocus, type FocusOptions } from "@mcp-b/ui-verifier/runner/keyboard";
import { attributeScenario, runBrowserCalibration } from "@mcp-b/ui-verifier/runner/calibration";
import { compareStorybook } from "@mcp-b/ui-verifier/runner/comparison";
import { planPairs, calibratePairs } from "@mcp-b/ui-verifier/calibration/pairs";
import { diagnosisTable } from "@mcp-b/ui-verifier/calibration/diagnosis";
import { compareStories, selectSignals } from "@mcp-b/ui-verifier/comparison";
import { proveComparison } from "@mcp-b/ui-verifier/lean/comparison";
import { proveDiagnosis } from "@mcp-b/ui-verifier/lean/diagnosis";
import { createElement, type ProfilerOnRenderCallback } from "react";
import { checkRegion, type RegionPlan } from "@mcp-b/ui-verifier/performance/region";
import { trackCommits } from "@mcp-b/ui-verifier/storybook/screen";
import type { Reporter } from "vitest/node";
import QualityReporter from "@mcp-b/ui-verifier/vitest/reporter";
import { storybookReporter } from "@mcp-b/ui-verifier/vitest/storybook";
import { contrastRatios } from "@mcp-b/ui-verifier/browser/contrast";
import { proveJsxComposition } from "@mcp-b/ui-verifier/lean/composition";
import { checkDetails, detailSchedules } from "@mcp-b/ui-verifier/behavior/details";
import { proveDetailGate } from "@mcp-b/ui-verifier/lean/details";
import { proveMemo } from "@mcp-b/ui-verifier/lean/memo";
import { proveQuantityModel } from "@mcp-b/ui-verifier/lean/quantity";
import type { Options } from "@mcp-b/ui-verifier/storybook/inputs";
import { collectHealth } from "@mcp-b/ui-verifier/health";
import { healthPlugin } from "@mcp-b/ui-verifier/health/plugin";
import { layoutInventory } from "@mcp-b/ui-verifier/health/layout";
import { buildHealthPage } from "@mcp-b/ui-verifier/dashboard/build";
import { HealthDashboard, readHealthPage } from "@mcp-b/ui-verifier/dashboard";
import "@mcp-b/ui-verifier/storybook/canvas.css";
import "@mcp-b/ui-verifier/storybook/health.css";
import { checkStyleSupport } from "@mcp-b/ui-verifier/runner/css-support";
import { runBrowserMatrix, type BrowserSuite } from "@mcp-b/ui-verifier/runner/matrix";
import { auditElements } from "@mcp-b/ui-verifier/docs/audit-elements";
import { auditStorybook } from "@mcp-b/ui-verifier/docs";
import { sourceStoryDocs } from "@mcp-b/ui-verifier/docs/imports";
import { compareInventories } from "@mcp-b/ui-verifier/docs/components";
import { checkMarkup } from "@mcp-b/ui-verifier/docs/markup";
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
} from "@mcp-b/ui-verifier/vitest/results";
import { runShard } from "@mcp-b/ui-verifier/vitest/shards";

const region: RegionPlan = { region: "Draft", control: "Checkout", maxCommits: 0 };
const onRender: ProfilerOnRenderCallback = trackCommits(region).onRender;
const options = {
  manifests: ["custom-elements.json"],
  requiredObservedAttributes: { "order-quantity": ["stale"] },
  targets: {
    "orders--choose": {
      action: {
        first: { host: "x-list", selector: "#a" },
        next: { host: "x-list", selector: "#b" },
        selected: "output",
        invoke: "#send",
        committed: "#log",
        records: ["A", "B"],
      },
    },
  },
} satisfies Options;
const ui = createElement(HealthDashboard, { book: "shop", options: { books: { shop: "Orders" } } });
const settings = previewPreferences({ presets: ["a", "b"] });
settings.apply(settings.initialGlobals, document.documentElement);
managerConfig({ landing: "health--docs" });
storyWidth("24rem");
checkMarkup([{ path: "doc.html", format: "html", text: "<div></div>" }], { contracts: [] });
const reporters = [
  new QualityReporter({ outputFile: "reports/cases.json" }),
  storybookReporter({ book: "shop", revision: "test", outputFile: "reports/stories.json" }),
] satisfies Reporter[];
contrastRatios([{ foreground: "#111", backgrounds: ["#fff", "rgb(0 0 0 / 10%)"] }]);
sourceStoryDocs({ packageName: "shop", subpaths: ["controls/"] });
const suites: BrowserSuite[] = [];
export const consumer = {
  checkPressFocus,
  scanFocus,
  variants: { sample: "variants" } satisfies FocusOptions,
  focus: {
    story: ["order--repaired"],
    control: 1,
    key: "Enter",
    fixedTime: new Date(0),
  } satisfies FocusOptions,
  attributeScenario,
  runBrowserCalibration,
  compareStorybook,
  checkRegion,
  onRender,
  planPairs,
  calibratePairs,
  diagnosisTable,
  compareStories,
  selectSignals,
  proveComparison,
  proveDiagnosis,
  reporters,
  proveJsxComposition,
  proveMemo,
  proveDetailGate,
  checkDetails,
  detailSchedules,
  proveQuantityModel,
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
  buildHealthPage,
  readHealthPage,
  collectHealth,
  ui,
  options,
};

import { scanRendered, type RenderedOptions } from "@mcp-b/ui-verifier/runner/rendered";
const review: RenderedOptions = { slots: ["list"] };
void scanRendered(review);
