# Distributing UI Verifier

## Install or upgrade

Use the [npm package](https://www.npmjs.com/package/@mcp-b/ui-verifier) in the project that owns Storybook. The [integration guide](docs/integration.md) covers the addon and browser checks.

```sh
npm install --save-dev @mcp-b/ui-verifier@0.21.0
```

Commit the manifest and lockfile together. Run `pnpm exec verify-ui --version` in that project to check the installed CLI. For releases before 0.21.0, use `node -p "require('@mcp-b/ui-verifier/package.json').version"`. Rebuild Storybook, replay a passing story and confirm that a deliberately broken fixture still fails for the expected reason. To roll back, revert the manifest and lockfile together.

## Install from a GitHub release

For a vendored copy, download the package and verify it against the [release](https://github.com/WebMCP-org/ui-verifier/releases/tag/v0.21.0). No GitHub account is required.

```sh
(
  set -e
  release=https://github.com/WebMCP-org/ui-verifier/releases/download/v0.21.0
  mkdir -p vendor/ui-verifier-0.21.0
  cd vendor/ui-verifier-0.21.0
  curl -fLsS "$release/ui-verifier.tgz" -o ui-verifier.tgz
  curl -fLsS "$release/ui-verifier.tgz.sha256" -o ui-verifier.tgz.sha256
  shasum -a 256 -c ui-verifier.tgz.sha256
)
```

Continue only after `ui-verifier.tgz: OK`. On Linux you can use `sha256sum -c`.

```sh
pnpm add -D ./vendor/ui-verifier-0.21.0/ui-verifier.tgz playwright@1.61.1 --ignore-scripts
pnpm exec playwright install chromium
```

Commit the archive and checksum with the dependency change. Use a new directory for each version. Replacing a `file:` archive in place can leave pnpm using the previous version. Remove the old archive once every project has switched.

## Check an unreleased change

Run `vp run test:consumer` for a local preview. To check an existing trusted archive at its source commit, run `node tests/pack.mjs /path/to/ui-verifier.tgz`. This executes the package.

[Verify](.github/workflows/ci.yml) builds once, checks the tarball contents, installs it outside the checkout and exercises the CLI, Vitest reporter, proofs and both Storybook renderers. A separate React project checks the guide’s pinned install command, substitutes the new tarball for the unpublished version and verifies both invoice outcomes. It also checks the API without UI peers on Node 24.11.0 and 26. Browser tests use the [repository pin](.node-version). CI audits the development and demo lockfiles for high and critical advisories.

For an unreleased [push to main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush), a signed-in contributor can copy the install command from the run summary. It pins a path by digest. The package artifact lasts 90 days and the preview lasts 14 days. Use a release for a lasting public download.

## Publish to npm and GitHub

For a change people will notice, run `pnpm changeset` and commit the generated Markdown with your PR. Choose a patch for a fix or a minor for a new feature. Describe what a user can now do. Skip a changeset for repository maintenance.

1. After [Verify](.github/workflows/ci.yml) passes on `main`, [Release](.github/workflows/release.yml) opens or updates one **ci: version packages** PR. [Changesets](https://github.com/changesets/action) collects the pending notes. `pnpm run changeset:version` updates the package, changelog, install commands, screenshots and download links.
2. Review the version, changes and links in that PR. If GitHub shows **Approve workflows** for the [bot PR](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow), review the diff and approve the Verify run. **Merge only when ready to publish.**
3. Verify builds and tests the merged commit. Release checks the [run and artifact](scripts/stage-release.sh), then [publishes the tested tarball](scripts/publish-release.sh) with npm provenance. It downloads the package from npm and compares the bytes before creating `v<version>` on GitHub. The release includes the same package, the runnable demo and their SHA-256 files.

An ordinary push without a version change cannot publish. The publish job uses a fresh GitHub-hosted runner without a dependency install, build or package lifecycle scripts. To inspect a successful push locally, check out its commit and run `bash scripts/stage-release.sh RUN_ID` with GitHub CLI, jq, unzip, tar and shasum installed.

### One-time maintainer setup

- Keep `main` protected with the `verify` check. Under **Settings → Actions → General**, allow GitHub Actions to create pull requests. Set the repository variable `RELEASE_REPOSITORY` to `WebMCP-org/ui-verifier`.
- Restrict the [`npm-publish` environment](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) to the branch `main`. Only the publish job requests an OIDC token.
- For [`@mcp-b/ui-verifier`](https://www.npmjs.com/package/@mcp-b/ui-verifier), configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions, repository `WebMCP-org/ui-verifier`, workflow filename `release.yml`, environment `npm-publish`, permission **Publish**. Keep long-lived npm tokens out of Actions. A maintainer with two-factor authentication can also use [npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust/) to inspect the configuration and add it if absent.

```sh
npm trust list @mcp-b/ui-verifier
npm trust github @mcp-b/ui-verifier --repository WebMCP-org/ui-verifier \
  --file release.yml --environment npm-publish --allow-publish
```

### Recover an interrupted release

npm can take several minutes to serve a new package. Release waits up to ten minutes for the public download. If npm accepted the publish but the download timed out, wait for the registry tarball to become available before retrying. Re-run the failed Release job for the same commit and Verify run within the preview's 14-day retention period. After a trust error, check the three identifiers above and the npm Publish permission. If npm already serves the identical tarball, the retry skips publication and finishes GitHub. If the tarball, tag target or hosted checksums disagree, stop and inspect the release. Never overwrite an existing version. Ship a correction with a new changeset.
