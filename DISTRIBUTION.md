# Distributing UI Verifier

## Install a verified build

1. Pick a successful [Verify push to main](https://github.com/WebMCP-org/ui-verifier/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush). The run summary links to the source commit, package and Orders demo.
2. Run the summary’s three lines in the consuming project. They use GitHub CLI to download that run’s package into `vendor/`, check the tarball against the SHA-256 from the run, and add the local file with pnpm. For a manual download, compare `shasum -a 256 ui-verifier.tgz` with the digest in the summary before installing.
3. Commit the tarball and lockfile together. Record the run link and checksum with the upgrade. A fresh checkout can then install with `pnpm install --frozen-lockfile` without access to this repository. Revert the same change to roll back.

The package artifact `ui-verifier-<commit>` lasts 90 days. The [Orders preview](examples/README.md) lasts 14 days and is available on pull requests too. Keep the archive you install. Repacking identical files on macOS and Linux can change the gzip header and invalidate a lockfile pin.

## Check a change

Run `vp run test:consumer` to build and exercise a local preview. To replay a trusted download at its source commit, run `node tests/pack.mjs /path/to/ui-verifier.tgz`. The consumer check runs the package’s code.

[Verify](.github/workflows/ci.yml) packs once. It checks the files, dependencies and package metadata in that archive, installs it outside the repository, and runs the CLI, Vitest reporter and both Storybooks. The API check without optional UI peers also runs on the minimum Node version and Node 26. The browser checks use the [repository pin](.node-version).

## Registry releases

The package is private. Verify has read access to the source and no publishing credentials. If we move to npm, follow the [SDK’s version PR process](https://github.com/WebMCP-org/agent-skills-ts-sdk/blob/main/docs/release.md). Set the package scope and visibility explicitly. Give only a dedicated release job on the canonical repository’s main branch access to a protected `npm-publish` environment. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for that workflow. npm can generate provenance when both the source repository and package are public.
