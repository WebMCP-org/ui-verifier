import { runScorecard } from "@mcp-b/ui-verifier/runner/scorecard";
import { updateHealthBuilds } from "@mcp-b/ui-verifier/health/builds";
import { profileHealth, screenHealth } from "./screen-health.ts";

const profile = process.argv.includes("--profile");
const name = profile ? "profile" : "screens";
const health = profile ? profileHealth : screenHealth;
const directory = "build-" + name;
const review = await runScorecard({
  folder: "results/" + name,
  books: { shop: { directory, label: "Orders" } },
  scenarios: {
    phone: { width: 320, height: 740, theme: "light" },
    laptop: { width: 1280, height: 800, theme: "light" },
  },
  log: console.log,
});
updateHealthBuilds(health(), { shop: directory });
console.log("Refresh Health in the matching Storybook to inspect each step.");
process.exitCode = review.exitCode;
