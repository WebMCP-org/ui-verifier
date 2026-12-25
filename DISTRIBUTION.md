# Distributing UI Verifier

## Install a verified build

1. Pick a successful [Verify push to main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush). The run summary links to the source commit, package and Orders demo.
2. Copy the install block into a shell in the consuming project. It downloads to a temporary directory, verifies the run’s SHA-256 and moves the files to a directory named for the first 16 digits of the digest. At a pnpm workspace root, change `-D` to `-Dw`. For a manual download, check `shasum -a 256 ui-verifier.tgz` against the summary and use the same directory and install command.
3. Check that `node -p "require('@mcp-b/ui-verifier/package.json').version"` prints the expected version. Remove the previous pin once nothing references it. Commit the new directory, manifest and lockfile together with the run link in the change. A fresh checkout can then install with `pnpm install --frozen-lockfile` without access to this repository. Revert the same change to roll back.

Replacing a `file:` tarball in place can update the lockfile while pnpm still loads the previous installation. Changing the path when the bytes change avoids that problem.

The package artifact `ui-verifier-<commit>` lasts 90 days. The [Orders preview](examples/README.md) lasts 14 days and is available on pull requests too. Keep the archive you install. Repacking identical files on macOS and Linux can change the gzip header and invalidate a lockfile pin.

## Check a change

Run `vp run test:consumer` to build and exercise a local preview. To replay a trusted download at its source commit, run `node tests/pack.mjs /path/to/ui-verifier.tgz`. The consumer check runs the package’s code.

[Verify](.github/workflows/ci.yml) packs once. It checks the files, dependencies and package metadata in that archive, installs it outside the repository, and runs the CLI, Vitest reporter and both Storybooks. The API check without optional UI peers also runs on the minimum Node version and Node 26. The browser checks use the [repository pin](.node-version). CI checks both the development lockfile and the lockfile included in the download for high and critical advisories before saving artifacts.

## Registry releases

The package is private. Verify has read access to the source and no publishing credentials. If we move to npm, follow the [SDK’s version PR process](https://github.com/WebMCP-org/agent-skills-ts-sdk/blob/main/docs/release.md). Set the package scope and visibility explicitly. Give only a dedicated release job on the canonical repository’s main branch access to a protected `npm-publish` environment. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for that workflow. npm can generate provenance when both the source repository and package are public.
