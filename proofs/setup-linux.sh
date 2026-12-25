#!/usr/bin/env bash
# Optional GitHub Actions step for x86-64 Linux. No package lifecycle hooks.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GITHUB_PATH:?}"
toolchain=$(cat "$(dirname "$0")/lean-toolchain")
version=${toolchain#leanprover/lean4:v}
release="lean-$version-linux"
stage=$(mktemp -d "$RUNNER_TEMP/lean.XXXXXXXX")
cd "$stage"
curl --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' \
  "https://github.com/leanprover/lean4/releases/download/v$version/$release.tar.zst" \
  --output lean.tar.zst
echo 'dd354d8f12414de3ca9c53290c70c38f4272bd6d6c9b659da24fd3438873bea1  lean.tar.zst' | sha256sum --check -
tar --zstd -xf lean.tar.zst --exclude='*.a' --exclude='*.ilean' "$release/bin" "$release/lib"
"$stage/$release/bin/lean" --version
echo "$stage/$release/bin" >> "$GITHUB_PATH"
