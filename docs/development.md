# Contributing to UI Verifier

[UI Verifier](../README.md) is an ESM package. A public import resolves directly to the module that owns the operation. Keep application policies, paths, selectors, deployment and CI decisions in the host.

| Source                                                       | Responsibility                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------- |
| `src/policy`                                                 | Recommended rules, policy resolution, verdicts and repair review      |
| `src/behavior`, `src/composition`, `src/react`, `src/markup` | Checks over declared state, source, manifests and service data        |
| `src/lean`, `proofs`                                         | Optional Node encoders and the Lean theorems they instantiate         |
| `src/browser`                                                | Observations made in the page, including open shadow roots            |
| `src/storybook`                                              | Addon, preset, manager, preview, build inputs and index               |
| `src/runner`                                                 | Preview servers, Playwright, samples, matrices and reports            |
| `src/health`                                                 | Source inventory, evidence readers, report generation and Vite plugin |
| `src/dashboard`                                              | React views and validation at the report boundary                     |
| `src/docs`, `src/vitest`, `src/performance`                  | Documentation checks, test completion and latency analysis            |
| `src/cli.ts`                                                 | Command selection and exit status                                     |

Keep checks callable without a Storybook or a browser process. A runner supplies observations. A check states its assumptions and returns a finding. The dashboard reads a shareable report, so preserve the distinction between private witnesses and projected data.

## Running checks locally

The [CI workflow](https://github.com/WebMCP-org/ui-verifier/blob/main/.github/workflows/ci.yml) pins Vite+ for formatting, lint and type checks. The reporter and the installed Orders example both use Vitest 5.1.2. Run `vp run typecheck` before `vp check` so the examples resolve the built declarations.

The [packed consumer check](https://github.com/WebMCP-org/ui-verifier/blob/main/tests/pack.mjs) installs the archive outside the checkout. It checks the export map, strict TypeScript consumers, the CLI, the Vitest reporter and both Storybook renderers. Set `UI_VERIFIER_PNPM_STORE` to reuse a pnpm store.

## Changing the package

1. Update [the export map](../package.json) when exposing a module. Import its public subpath in the [consumer fixture](https://github.com/WebMCP-org/ui-verifier/tree/main/tests/consumer).
2. Keep a single copy of the [Orders demonstration](https://github.com/WebMCP-org/ui-verifier/tree/main/tests/consumer/orders). The packed test copies files tracked by Git, including both Storybook configs. Stage new example files before running it.
3. Validate the affected contract at the end. Use `node --test tests/<name>.test.mjs` for a focused check. Use `vp run test:consumer` for packaging, Storybook and public type changes.
4. To check concurrent pointer input, run `vp exec playwright install firefox` and `UI_VERIFIER_TEST_FIREFOX=1 vp run test:consumer`. CI exercises a captured drag and an overlapping click against the packed runner.
5. For a change to [proofs](proofs.md), set `UI_VERIFIER_TEST_LEAN=1` on the packed test. CI also tries to certify deliberately incorrect verdicts for each model and requires Lean to reject them.
6. For a user-facing change, run `pnpm changeset` and commit the generated Markdown file with the change. The [release workflow](https://github.com/WebMCP-org/ui-verifier/blob/main/DISTRIBUTION.md#publish-to-npm-and-github) updates versions, changelogs and install instructions.

## Sending a change

Open a pull request against `main`. Explain the user-visible problem, include one small example and list the checks you ran. For a new rule, show a failure, a valid control and what happens when evidence is missing. Keep credentials, real customer data and private host reports out of fixtures and issues. Use [private reporting](https://github.com/WebMCP-org/ui-verifier/blob/main/SECURITY.md) for security findings.
