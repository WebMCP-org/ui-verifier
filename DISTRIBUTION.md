# Distributing UI Verifier

## Install or upgrade

Use the [npm package](https://www.npmjs.com/package/@mcp-b/ui-verifier) in the project that owns Storybook. The [integration guide](docs/integration.md) covers the addon and browser checks.

```sh
npm install --save-dev @mcp-b/ui-verifier@0.20.0
```

Commit the manifest and lockfile together. Check the installed version with `node -p "require('@mcp-b/ui-verifier/package.json').version"`. Rebuild Storybook, replay a passing story and confirm that a deliberately broken fixture still fails for the expected reason. To roll back, revert the manifest and lockfile together.

## Install from a GitHub release

For a vendored copy, download the package and verify it against the [release](https://github.com/WebMCP-org/ui-verifier/releases/tag/v0.20.0). No GitHub account is required.

```sh
(
  set -e
  release=https://github.com/WebMCP-org/ui-verifier/releases/download/v0.20.0
  mkdir -p vendor/ui-verifier-0.20.0
  cd vendor/ui-verifier-0.20.0
  curl -fLsS "$release/ui-verifier.tgz" -o ui-verifier.tgz
  curl -fLsS "$release/ui-verifier.tgz.sha256" -o ui-verifier.tgz.sha256
  shasum -a 256 -c ui-verifier.tgz.sha256
)
```

Continue only after `ui-verifier.tgz: OK`. On Linux you can use `sha256sum -c`.

```sh
pnpm add -D ./vendor/ui-verifier-0.20.0/ui-verifier.tgz playwright@1.61.1 --ignore-scripts
pnpm exec playwright install chromium
```

Commit the archive and checksum with the dependency change. Use a new directory for each version. Replacing a `file:` archive in place can leave pnpm using the previous version. Remove the old archive once every project has switched.

## Check an unreleased change

Run `vp run test:consumer` for a local preview. To check an existing trusted archive at its source commit, run `node tests/pack.mjs /path/to/ui-verifier.tgz`. This executes the package.

[Verify](.github/workflows/ci.yml) builds once, checks the tarball contents, installs it outside the checkout and exercises the CLI, Vitest reporter, proofs and both Storybook renderers. A separate React project checks the guide’s pinned install command, substitutes the new tarball for the unpublished version and verifies both invoice outcomes. It also checks the API without UI peers on Node 24.11.0 and 26. Browser tests use the [repository pin](.node-version). CI audits the development and demo lockfiles for high and critical advisories.

For an unreleased [push to main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush), a signed-in contributor can copy the install command from the run summary. It pins a path by digest. The package artifact lasts 90 days and the preview lasts 14 days. Use a release for a lasting public download.

## Publish to npm and GitHub

1. Update the version in `package.json`, the changelog and all pinned references in the README, guides and demo. Merge the change after Verify passes. Wait for the **push** build of that exact commit.
2. Check out that commit in a clean clone. With [GitHub CLI](https://cli.github.com/manual/gh_release_create), `jq`, `unzip`, `tar` and `shasum` installed, stage the run by numeric ID.

   ```sh
   bash scripts/stage-release.sh RUN_ID
   ```

   The script checks the workflow, commit, ZIP digest, tarball checksum, package identity and required files. It leaves four files in `artifacts/release/v<version>/`. Keep the original bytes. Repacking can change the digest even with identical source.

3. Inspect the ZIP in a fresh folder. Follow [the demo](examples/README.md) with a frozen install. Record the commit, Verify run, both SHA-256 digests, changes and limitations in `release-notes.md`.
4. Create a draft with these four files. The Verify workflow has read-only repository access and never publishes a release.

   ```sh
   tag=v$(node -p "require('./package.json').version")
   gh release create "$tag" --repo WebMCP-org/ui-verifier --draft \
     --target "$(git rev-parse HEAD)" --title "UI Verifier $tag" \
     --notes-file release-notes.md artifacts/release/"$tag"/*
   ```

5. Review the draft target and the four files. Use a maintainer account with publish access to `@mcp-b` to [publish the staged tarball](https://docs.npmjs.com/cli/v11/commands/npm-publish/) with public access. Verify that the registry serves the same bytes before marking the GitHub release as latest.
6. From a signed-out session, verify both release checksums and follow [the install guide](docs/integration.md) with the registry package. Publish fixes under a new version so existing lockfiles keep working.
