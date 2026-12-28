# Verify one interaction in Storybook

Select invoice **1043** and click **Approve**. Did the callback receive **1043**, exactly once? This guide adds a local story, shows a stale callback in the UI Verifier panel and runs the same check in CI. It never contacts a payment service.

Want to try it before changing a project? [Download the Orders demo](https://github.com/WebMCP-org/ui-verifier/releases/download/v0.19.1/ui-verifier-demo.zip) and follow the README inside. It includes React, native custom elements and a lockfile.

## Install the release

Run these commands in the package that owns your Storybook. Use Node **24.11.0+**. The example uses pnpm **11.9.0**, Storybook **11.1.0**, `@storybook/react-vite`, Vite **8** and React **19**. See the [peer ranges](../package.json) if you already have these dependencies. The [web components example](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/config.ts) uses `@storybook/web-components-vite` and the preset’s default preview annotations.

The [MIT release](https://github.com/WebMCP-org/ui-verifier/releases/tag/v0.19.1) includes an installable tarball. You can download it without a GitHub account, a registry token or a source checkout.

```sh
(
  set -e
  release=https://github.com/WebMCP-org/ui-verifier/releases/download/v0.19.1
  mkdir -p vendor/ui-verifier-0.19.1
  cd vendor/ui-verifier-0.19.1
  curl -fLsS "$release/ui-verifier.tgz" -o ui-verifier.tgz
  curl -fLsS "$release/ui-verifier.tgz.sha256" -o ui-verifier.tgz.sha256
  shasum -a 256 -c ui-verifier.tgz.sha256
)
```

Continue only after `ui-verifier.tgz: OK`. On Linux you can use `sha256sum -c ui-verifier.tgz.sha256`. At a pnpm workspace root use `-Dw`. With npm, replace `pnpm add -D` with `npm install --save-dev` and `pnpm exec` with `npx`.

```sh
pnpm add -D ./vendor/ui-verifier-0.19.1/ui-verifier.tgz playwright@1.61.1 --ignore-scripts
pnpm exec playwright install chromium
```

These commands skip install scripts so a fresh project can run unattended. If your application relies on build scripts, follow its [reviewed dependency policy](https://pnpm.io/cli/approve-builds). Install Chromium explicitly as shown above.

Commit the versioned directory, manifest and lockfile together. Check that Git includes the `.tgz` if your project ignores archives. Use a new path for each [upgrade](https://github.com/WebMCP-org/ui-verifier/blob/main/DISTRIBUTION.md). Vitest and Lean are optional. The Storybook panel works without Playwright. Install Playwright for CLI browser checks.

## Register the addon

You can start with `"@mcp-b/ui-verifier/storybook"` in your existing `addons` array for the default checks. For the invoice check, use the configured entry below **once**. Keep your other addons, framework and story globs. The panel will actually click the controls. Use synthetic data and local handlers.

```ts
// .storybook/main.ts
import type { StorybookConfig } from "@storybook/react-vite";
import { recommended } from "@mcp-b/ui-verifier";
import type { Options, Target } from "@mcp-b/ui-verifier/storybook/inputs";

const action: Target["action"] = {
  first: "#first",
  next: "#next",
  selected: "#selected",
  invoke: "#approve",
  committed: "#approvals",
  records: ["1042", "1043"],
};

const options = {
  preset: {
    name: "billing",
    version: "1.0.0",
    extends: [recommended],
    rules: { ST08: { targets: ["billing-approval--stale", "billing-approval--review"] } },
  },
  targets: {
    "billing-approval--stale": { action },
    "billing-approval--review": { action },
  },
} satisfies Options;

export default {
  framework: "@storybook/react-vite",
  stories: ["../src/**/*.stories.tsx"],
  addons: [{ name: "@mcp-b/ui-verifier/storybook", options }],
} satisfies StorybookConfig;
```

`targets` tells the browser how to collect evidence. The policy makes `ST08` required on these story IDs, so a missing observation cannot quietly pass.

If your preview uses `definePreview`, add `uiVerifier()` to that factory’s existing addons. A regular preview object gets its annotations from the preset and needs no edit.

```ts
// .storybook/preview.ts
import { definePreview } from "@storybook/react-vite";
import uiVerifier from "@mcp-b/ui-verifier/storybook/addon";

export default definePreview({ addons: [uiVerifier()] });
```

## See a real failure

```tsx
// src/Approval.stories.tsx
import * as React from "react";

function Approval({ stale }: { stale: boolean }) {
  const [selected, select] = React.useState("1042");
  const [log, record] = React.useState<string[]>([]);
  function approve(id: string) {
    record((previous) => [...previous, id]);
  }
  return (
    <div>
      <button id="first" onClick={() => select("1042")}>
        Invoice 1042
      </button>
      <button id="next" onClick={() => select("1043")}>
        Invoice 1043
      </button>
      <p>
        Selected invoice <strong id="selected">{selected}</strong>
      </p>
      <button id="approve" onClick={() => approve(stale ? "1042" : selected)}>
        Approve
      </button>
      <ol id="approvals">
        {log.map((id, i) => (
          <li key={i}>{id}</li>
        ))}
      </ol>
    </div>
  );
}

export default { title: "Billing/Approval", component: Approval };
export const Stale = { args: { stale: true } };
export const Review = { args: { stale: false } };
```

Start `pnpm exec storybook dev -p 6006`. Open **Billing → Approval → Stale** and select the **UI Verifier** panel. Expand **ST08**. The selection reads **1043**, while the log records **1042**. Switch to **Review**. The callback now gets the selected ID. **Replay** remounts the story and repeats the interaction.

## Run the check in CI

Build once from the same checkout as the verifier. In a second terminal, run the passing story first.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec playwright install chromium
pnpm exec storybook build -o storybook-static
pnpm exec verify-ui stories storybook-static --story billing-approval--review --json > review.json
```

On a fresh Linux runner use `pnpm exec playwright install --with-deps chromium`. Preserve the verifier’s exit code when saving JSON. To confirm that the check can catch the mistake, run the broken story separately. **This command should exit 1.**

```sh
pnpm exec verify-ui stories storybook-static --story billing-approval--stale --json > stale.json
```

Look for `ruleId` equal to `ST08` in `reports[0].findings`. The failing finding has `expected: "1043"` and `observed: "1042"`. The passing report has `exitCode: 0`. Review raw results before sharing them.

| Exit | Meaning                      | Next step                                                  |
| ---- | ---------------------------- | ---------------------------------------------------------- |
| 0    | No blocking findings         | Check that the intended rule ran and passed.               |
| 1    | A blocking check failed      | Inspect the steps, expected value and observation.         |
| 2    | Required evidence is missing | Check the selectors, story ID and rendered callback log.   |
| 3    | Invalid input or run error   | Check the build, browser installation and CLI diagnostics. |

## Move the check to your own component

1. Build your Storybook. List its actual story IDs from the package root.

   ```sh
   node -e 'for (const e of Object.values(require("./storybook-static/index.json").entries)) if (e.type === "story") console.log(e.id)'
   ```

2. Replace both sample IDs in **both** the policy and the target map with your own story ID. Use your component’s real handler and record each callback argument in a separate direct child of the log. Reading the selected label twice would miss the bug.
3. Point each selector at exactly one element. The visible selected text must be the fixture ID. Keep the same action button mounted across selections. This check expects a synchronous result. Use a [recorded trace](contracts.md#check-which-record-an-action-affects) for a longer workflow.
4. Rebuild and run `--story your-story-id`. Keep the broken case in an isolated test fixture if you run all stories in CI. Remove its ID and target from your production config.

If **UI Verifier** never replies, check the preview registration and restart Storybook. A static build should have both `index.json` and `ui-verifier.json`. Rebuild after changing the policy or upgrading the verifier. A missing required story produces `CV01` even when you select a different story. Use a trusted build with local fixtures and assets.

[Configure more checks](storybook.md) · [Add a health page](health.md#add-a-health-page) · [Check composition](contracts.md#check-how-parts-fit-together) · [Compare stories](studies.md) · [Replay a Lean proof](proofs.md)
