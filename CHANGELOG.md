# Changelog

## 0.21.0

### Minor Changes

- 121e986: [Scope an axe exception](docs/evidence.md#policy-and-ci) to one rule. Existing plain `axe` exceptions still cover every axe finding in the story. Expired exceptions now warn and lose effect without stopping the Storybook build.
- 121e986: [Check focus after activation](docs/browser.md#check-focus-after-a-key-press) and Escape, compare the [sampling modes](docs/browser.md#choose-how-much-to-check) and [review keyboard results in Health](docs/health.md#find-lost-keyboard-focus).

  [Configure custom elements](docs/storybook.md#verify-custom-elements) with CSS-only attributes, events sent from the host and action selectors inside open shadow roots. The standalone runner also identifies blocked service worker registrations.

  Inspect [blocked requests](docs/storybook.md#inspect-blocked-requests) even when a story passes. Keyboard checks also indicate which [control to replay](docs/browser.md#check-the-result-of-an-action).

- 121e986: [Verify named steps in Storybook](docs/screens.md) with a held reply, a focused draft or an independent callback log. Missing observations stay visible in the panel, CLI and [health dashboard](docs/health.md#track-screen-steps).

  [Check a return visit](docs/screens.md#catch-a-late-reply) for stale replies. Replay the possible delivery orders and optionally [verify the reply decision with Lean](docs/proofs.md#which-reply-can-update-the-screen).

  [Count updates to a retained region](docs/rendering.md) during a confirmed change. Health shows the budget, separates advisory failures and flags missing profiling evidence.

  Try the Orders screen at two widths. Three optional [agent skills](skills/) cover building the shared screen, checking its behavior and repairing a regression.

### Patch Changes

- 1e5f9d1: Check the installed CLI with `verify-ui --version` or `verify-ui -v`. Both print the package version even when the project has no browser or Storybook dependencies.
- 121e986: Keep reports, preview links and Replay with the selected Storybook when composed books use the same story ID.

  Use `verify-ui focus --help` or `verify-ui help <command>` for options. Missing inputs now point to the command you ran.

## [0.20.0](https://github.com/WebMCP-org/ui-verifier/releases/tag/v0.20.0) · 2026-12-30

### Added

- Install `@mcp-b/ui-verifier` from npm. The GitHub release also includes the package archive, an independent Orders demo and checksums for both.
- [Run the Orders repair exercise](https://github.com/WebMCP-org/ui-verifier/pull/28) in Chromium. A second example exposes a fix that always writes zero. Replay the resulting models with Lean if you want to inspect the proofs.

### Fixed

- [Include typed Storybook factories](https://github.com/WebMCP-org/ui-verifier/pull/27) in the health inventory. Your total story count may increase if the previous version missed typed playgrounds.

[Compare with 0.19.1](https://github.com/WebMCP-org/ui-verifier/compare/v0.19.1...v0.20.0)
