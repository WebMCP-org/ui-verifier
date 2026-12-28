# Distributing UI Verifier

## Install or upgrade

Use the [public release](https://github.com/WebMCP-org/ui-verifier/releases) and follow the [integration guide](docs/integration.md). The package name is `@mcp-b/ui-verifier`. The `private` flag prevents accidental publication to npm. The source and release archives are MIT licensed.

Each release lives at a new path, for example `vendor/ui-verifier-0.19.1/ui-verifier.tgz`. Replacing a `file:` archive in place can leave pnpm loading a previous installation. Commit the archive, checksum, manifest and lockfile together. Revert the same change to roll back.

Check the installed version with `node -p "require('@mcp-b/ui-verifier/package.json').version"`. Rebuild Storybook, replay a known passing story and confirm that a deliberately broken fixture still fails for the expected reason. Remove the old archive after checking that no package still references it.

## Check an unreleased change

Run `vp run test:consumer` for a local preview. To check an existing trusted archive at its source commit, run `node tests/pack.mjs /path/to/ui-verifier.tgz`. This executes the package.

[Verify](.github/workflows/ci.yml) builds once, checks the tarball contents, installs it outside the checkout and exercises the CLI, Vitest reporter, proofs and both Storybook renderers. A separate React project runs the guide’s install commands and checks both invoice outcomes. It also checks the API without UI peers on Node 24.11.0 and 26. Browser tests use the [repository pin](.node-version). CI audits the development and demo lockfiles for high and critical advisories.

For an unreleased [push to main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush), a signed-in contributor can copy the install command from the run summary. It pins a path by digest. The package artifact lasts 90 days and the preview lasts 14 days. Use a release for a lasting public download.

## Publish a GitHub release

1. Update the version in `package.json` and the pinned download links and paths in the README, guides and example. Merge the change after Verify passes. Wait for the **push** build of that exact commit.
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

5. Review the target and downloads, then publish the draft. From a signed-out session, verify both checksums and follow [the install guide](docs/integration.md). Publish fixes under a new version so existing lockfiles keep working.
