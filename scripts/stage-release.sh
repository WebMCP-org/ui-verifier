#!/usr/bin/env bash
# Stage the exact public files from a successful main build. Never re-pack a tested tarball.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=WebMCP-org/ui-verifier
run=${1:?Pass the numeric Verify run ID}
[[ $run =~ ^[0-9]+$ ]] || { echo "Expected a numeric run ID" >&2; exit 1; }
sha=$(git rev-parse HEAD)
version=$(git show HEAD:package.json | jq -er .version)
api="repos/$repo/actions/runs/$run"

gh api "$api" | jq -e --arg sha "$sha" '
  .path == ".github/workflows/ci.yml" and .event == "push" and
  .head_repository.full_name == "WebMCP-org/ui-verifier" and
  .head_branch == "main" and .head_sha == $sha and .conclusion == "success"
' >/dev/null || { echo "Check out the exact commit of a successful Verify push to main" >&2; exit 1; }

artifact=$(gh api "$api/artifacts" | jq -e '
  [.artifacts[] | select(.name == "ui-verifier-preview" and (.expired | not))]
  | if length == 1 then .[0] else error("Expected one current preview") end
')
id=$(jq -er .id <<<"$artifact")
digest=$(jq -er '.digest | select(startswith("sha256:"))' <<<"$artifact")
dir="artifacts/release/v$version"
mkdir -p artifacts/release
mkdir "$dir"
cd "$dir"
gh api "repos/$repo/actions/artifacts/$id/zip" > ui-verifier-demo.zip
printf '%s  ui-verifier-demo.zip\n' "${digest#sha256:}" > ui-verifier-demo.zip.sha256
shasum -a 256 -c ui-verifier-demo.zip.sha256
unzip -q ui-verifier-demo.zip ui-verifier.tgz ui-verifier.tgz.sha256
[[ $(awk 'END {print NR}' ui-verifier.tgz.sha256) == 1 ]]
grep -Eq '^[0-9a-f]{64}  ui-verifier\.tgz$' ui-verifier.tgz.sha256
shasum -a 256 -c ui-verifier.tgz.sha256
tar -xOzf ui-verifier.tgz package/package.json | jq -e --arg version "$version" '
  .name == "@mcp-b/ui-verifier" and .version == $version and .license == "MIT"
' >/dev/null
for file in LICENSE README.md orders/pnpm-lock.yaml orders/.storybook/main.ts \
  orders/.storybook-native/main.ts orders/.storybook-screens/main.ts \
  orders/screen.stories.ts orders/measure-screens.ts proofs/original.lean proofs/repaired.lean \
  orders/revisit.ts orders/invoice.ts proofs/invoice.lean proofs/recordOnly.lean; do
  unzip -p ui-verifier-demo.zip "$file" > /dev/null
done
echo "Staged $dir from https://github.com/$repo/actions/runs/$run at $sha"
cat ./*.sha256
