import { parseArgs } from "node:util";
import { runBrowserCalibration } from "@mcp-b/ui-verifier/runner/calibration";
import { compareStorybook } from "@mcp-b/ui-verifier/runner/comparison";
import { readHealthRevision, updateHealthBuilds } from "@mcp-b/ui-verifier/health/builds";
import { orderHealth } from "./config.ts";
import { studyOptions } from "./scenarios.ts";

const {
  values: { native, prove },
} = parseArgs({
  options: {
    native: { type: "boolean", default: false },
    prove: { type: "boolean", default: false },
  },
});
const directory = native ? "build-native" : "build-react";
const { folder, calibration, comparison } = studyOptions(native);
if (readHealthRevision(directory) !== orderHealth(native).revision)
  throw new Error("Rebuild the Orders Storybook.");
const controls = await runBrowserCalibration({
  books: { shop: { directory } },
  engines: ["chromium"],
  scenarios: calibration.scenarios,
  pairs: true,
  concurrency: 2,
  prove,
  out: folder + "/calibration.json",
});
const { comparison: summary } = await compareStorybook(directory, {
  ...comparison,
  prove,
  out: folder + "/comparison.json",
});
const report = orderHealth(native);
if (controls.outcome !== "pass" || report.verification.problems.length)
  throw new Error("Review the observations in " + folder);
updateHealthBuilds(report, { shop: directory });
console.log(
  "Checked",
  report.calibration?.controls.length,
  "controls and",
  report.calibration?.pairs.length,
  "pairs.",
  summary.unresolved,
  summary.unresolved === 1
    ? "story pair needs behavioral review. Open Health in"
    : "story pairs need behavioral review. Open Health in",
  directory,
);
