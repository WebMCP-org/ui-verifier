# UI Verifier

UI Verifier checks whether a component does what a story promises. For example, does a reset quantity of zero submit zero? Does an approval act on the selected record? Does a required part stay inside its owner across every supported conditional branch?

Use the Storybook panel during development and the same checks against a static build in CI. The design system owns its selectors, policies, sources and fixtures. The package ships no product defaults.

## Try a known failure

Download **ui-verifier-preview** from a successful [Verify run on main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush) and [run Orders](https://github.com/WebMCP-org/ui-verifier/blob/main/examples/README.md). The example includes a broken and repaired implementation in React and native custom elements. Both run on stock Vite. The same archive supplies the package used below.

## Add it to your project

The package is private. For a new install or upgrade, use the [verified package and checksum](https://github.com/WebMCP-org/ui-verifier/blob/main/DISTRIBUTION.md) in the run summary. Use Node 24.11 or newer. For the addon use Storybook 11.1 with the Vite builder. The browser runner uses Playwright. HTML, service and policy checks can run without a browser or UI framework.

After installing the package, add the browser runner if you need it.

```sh
pnpm add -D playwright@1.61.1
pnpm exec playwright install chromium
```

Add `"@mcp-b/ui-verifier/storybook"` to `addons` in `.storybook/main.ts`. With a CSF factory, also [register the preview addon](docs/storybook.md). Start with one story in a trusted, local build.

```sh
pnpm exec storybook build
pnpm exec verify-ui stories storybook-static --story order--repaired --json
```

Substitute your story ID. Standard browser checks run automatically. For an interaction, declare the selectors and expected result in the [Storybook options](docs/storybook.md). Keep a broken example alongside the repair to confirm the check detects the original failure.

## Guides

| Goal                                                                          | Start here                              |
| ----------------------------------------------------------------------------- | --------------------------------------- |
| Install the panel, configure a project policy or replay one story             | [Storybook](docs/storybook.md)          |
| Verify which record an action affects or constrain part ownership and slots   | [Contracts](docs/contracts.md)          |
| Replay JSX, React memo and quantity model proofs with Lean 4                  | [Proofs](docs/proofs.md)                |
| Inspect token usage, redundant stories, layout and evidence in Storybook Docs | [Health dashboard](docs/health.md)      |
| Check keyboard input, reachability, browser support or delivered bytes        | [Browser suites](docs/browser.md)       |
| Compare previews, audit documentation or detect missing Vitest cases          | [Reports and CI](docs/reports.md)       |
| Understand formula, model and browser results, policy locks and exit codes    | [Evidence and limits](docs/evidence.md) |

A formula covers the supported syntax and declared variables. A model covers reachable states in the supplied transition system. Browser evidence covers the scenarios actually observed. Unsupported or missing evidence can yield `unknown`. Only the [policy](docs/evidence.md#policy-and-ci) decides which results block CI.

## Working on the verifier

Use the [Vite+ CLI](https://viteplus.dev/guide/global-cli) and the pnpm version in `package.json`. CI pins the CLI separately so its bundled Vitest stays outside the reporter project.

```sh
vp install --frozen-lockfile --ignore-scripts
vp exec playwright install chromium
vp run test:consumer
```

The [consumer check](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/pack.mjs) packs the library, checks its exports and installs it outside this checkout. It checks the CLI, strict TypeScript, a Vitest reporter and both Storybook renderers. A successful run writes the verified archive, example and lockfile to `artifacts/`. Set `UI_VERIFIER_PNPM_STORE` to reuse a pnpm store.

Choose a focused test under `tests/` when the approach is settled. Run `vp run typecheck` before `vp check` so the examples resolve the built declarations. The public entry points are listed in [package.json](./package.json). See the [source layout](docs/development.md) before adding an integration.
