import { runScorecard } from "@mcp-b/ui-verifier/runner/scorecard";
import { updateHealthBuilds } from "@mcp-b/ui-verifier/health/builds";
import { folder, screenHealth } from "./screen-health.ts";

// The original and late-display examples deliberately fail. The same
// reports feed Health in the development Storybook on the next refresh.
const review = await runScorecard({
  folder,
  books: { shop: { directory: "build-screens", label: "Orders" } },
  scenarios: {
    phone: { width: 320, height: 740, theme: "light" },
    laptop: { width: 1280, height: 800, theme: "light" },
  },
  log: console.log,
});
updateHealthBuilds(screenHealth(), { shop: "build-screens" });
console.log("Refresh Health in the screen Storybook to inspect each step.");
process.exitCode = review.exitCode;
