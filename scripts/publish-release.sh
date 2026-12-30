#!/usr/bin/env bash
# Run only in the protected GitHub job. A retry may finish a partial release,
# but it must never replace a package, move a tag or rebuild the tarball.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=WebMCP-org/ui-verifier
run=${1:?Pass the successful Verify run ID}
sha=$(git rev-parse HEAD)
version=$(jq -er '.version | select(test("^[0-9]+[.][0-9]+[.][0-9]+$"))' package.json)
tag="v$version"
dir="artifacts/release/$tag"
registry=https://registry.npmjs.org
url="$registry/@mcp-b/ui-verifier/-/ui-verifier-$version.tgz"
[[ $GITHUB_WORKFLOW_REF == "$repo/.github/workflows/release.yml@refs/heads/main" &&
   $GITHUB_REPOSITORY == "$repo" && $GITHUB_REF == refs/heads/main && $GITHUB_SHA == "$sha" ]] ||
  { echo "Expected the verified main checkout" >&2; exit 1; }

bash scripts/stage-release.sh "$run"
node scripts/release-notes.mjs > "$RUNNER_TEMP/notes.md"
{
  printf '\n[Source](https://github.com/%s/commit/%s) · [Verify run](https://github.com/%s/actions/runs/%s)\n\n' "$repo" "$sha" "$repo" "$run"
  echo '```'
  cat "$dir"/*.sha256
  echo '```'
} >> "$RUNNER_TEMP/notes.md"

# Reject a tag belonging to another build before sending any bytes to npm.
target=$(gh api "repos/$repo/git/matching-refs/tags/$tag" --jq ".[] | select(.ref == \"refs/tags/$tag\") | .object.sha")
[[ -z $target || $target == "$sha" ]] || { echo "$tag points to another commit" >&2; exit 1; }

fetch_package() {
  curl --silent --show-error --retry 3 --output "$RUNNER_TEMP/registry.tgz" --write-out '%{http_code}' "$url"
}

status=$(fetch_package)
if [[ $status == 404 ]]; then
  env -u GH_TOKEN npm publish "$dir/ui-verifier.tgz" --access public --registry="$registry/" --ignore-scripts --provenance
  for delay in 1 2 4 8 16 32; do
    sleep "$delay"
    status=$(fetch_package)
    [[ $status == 404 ]] || break
  done
fi
[[ $status == 200 ]] || { echo "npm returned HTTP $status for $version" >&2; exit 1; }
cmp "$dir/ui-verifier.tgz" "$RUNNER_TEMP/registry.tgz" ||
  { echo "The registry tarball differs from Verify. Stop and investigate." >&2; exit 1; }

if [[ -z $target ]]; then
  gh release create "$tag" --repo "$repo" --target "$sha" --title "UI Verifier $tag" \
    --notes-file "$RUNNER_TEMP/notes.md" "$dir"/*
fi

# Check all four hosted files, including on a retry after publication.
gh release view "$tag" --repo "$repo" --json isDraft,assets --jq \
  'select(.isDraft == false) | .assets[] | [.name, .digest] | @tsv' > "$RUNNER_TEMP/assets"
for asset in "$dir"/*; do
  digest=$(sha256sum "$asset" | cut -d' ' -f1)
  grep -Fxq "$(basename "$asset")"$'\t'"sha256:$digest" "$RUNNER_TEMP/assets" ||
    { echo "Missing or mismatched GitHub asset $asset" >&2; exit 1; }
done
echo "Verified $tag on npm and GitHub at $sha"
