# Storybook integration

[UI Verifier](../README.md) · [Install and run a complete example](integration.md)

## Add to an existing Storybook

The [preset](https://storybook.js.org/docs/addons/writing-presets) installs a preview and a manager panel. It reads declared inputs, watches them during development and emits `ui-verifier.json` next to `index.json` during a static build.

In `.storybook/main.ts`, append `"@mcp-b/ui-verifier/storybook"` to `addons`. Use the configured entry below instead if you need a policy or targets.

For [CSF 4](https://storybook.js.org/docs/addons/addon-migration-guide) also register the preview addon in the existing factory. A factory composes its own addons, so it skips legacy preset annotations.

```ts
// .storybook/preview.ts
import { definePreview } from "@storybook/react-vite";
import uiVerifier from "@mcp-b/ui-verifier/storybook/addon";

export default definePreview({ addons: [uiVerifier()] });
```

Keep organization rules in a [project preset](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/policy.ts) that extends `recommended`. Pass it as `options.preset` in Storybook or use `--preset ./policy.ts` in the CLI. The CLI executes that module, so use only trusted code.

To opt in to a source proof and browser replay, replace that entry with the configured form. All file paths are relative to the Vite project root. Match keys to the story IDs in the built index.

```ts
import { recommended } from "@mcp-b/ui-verifier";
import type { Options } from "@mcp-b/ui-verifier/storybook/inputs";

const options = {
  preset: {
    name: "billing",
    version: "1.0.0",
    extends: [recommended],
    rules: {
      RC01: { severity: "error", targets: ["billing-approval--review"] },
      ST08: { severity: "error", targets: ["billing-approval--review"] },
    },
  },
  targets: {
    "billing-approval--review": {
      memo: { file: "src/ApproveButton.tsx" },
      action: {
        first: "#first-invoice",
        next: "#next-invoice",
        selected: "#current-invoice",
        invoke: "#approval button",
        committed: "#approved-invoices",
        records: ["1042", "1043"],
      },
    },
  },
} satisfies Options;

// One entry inside the existing addons array
const verifier = { name: "@mcp-b/ui-verifier/storybook", options };
```

Use a safe fixture with one matching element per selector. The browser will click the control. Observe the selected and recorded identifiers separately. Missing or ambiguous observations are unknown. Run against a trusted static build.

```sh
pnpm exec storybook build
pnpm exec verify-ui stories storybook-static --story billing-approval--review --json
```

Repeat `--story` or select a substring with `--filter`. The standalone defaults are a dark 320 × 780 viewport, reduced motion, four workers and a 15,000 ms timeout per wait. Use `--width`, `--height`, `--theme`, `--motion no-preference`, `--forced-colors`, `--workers` and `--timeout` to pin the run. A story can override its requested theme. `--initial` requests Storybook's embedded render without the play function. Independent configured actions can still run. A contract requiring events during play will report missing observations.

The CLI serves a trusted static build on loopback. Every story gets a fresh Chromium context. External HTTP requests are blocked and counted, and service workers are disabled. Provide local assets and deterministic fixtures. A successful render alone does not exercise an interaction. The report distinguishes `rendered`, `initial`, `played` and `failed`. The runner checks the render phases as well as Storybook's final status. See [Storybook interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing).

If a loader waits for a service worker, the standalone runner can fail before the story renders. When [Playwright](https://playwright.dev/docs/service-workers) reports a blocked registration, look for `environment.blockedServiceWorkerRegistrations` in the JSON. Failed story checks include the warning. A story that handles the block keeps its own result. Confirm that any expected mock actually answered. For worker-dependent fixtures such as browser MSW, use the project's compatible browser runner or supply a local fixture for this replay.
