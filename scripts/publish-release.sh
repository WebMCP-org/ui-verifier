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

registry_status() {
  curl --silent --show-error --retry 3 --max-time 30 --output "$2" --write-out '%{http_code}' "$1"
}

archive="$RUNNER_TEMP/registry.tgz"
status=$(registry_status "$url" "$archive")
if [[ $status == 404 ]]; then
  # A version can be indexed while its download is still unavailable. The
  # first 0.21.0 publish took several minutes to reach the public registry.
  metadata=$(registry_status "$registry/@mcp-b%2fui-verifier/$version" /dev/null)
  case "$metadata" in
    200) echo "npm already lists $version. Waiting for the archive." ;;
    404) env -u GH_TOKEN npm publish "$dir/ui-verifier.tgz" --access public --registry="$registry/" --ignore-scripts --provenance ;;
    *) echo "npm metadata returned HTTP $metadata for $version" >&2; exit 1 ;;
  esac
  for attempt in {1..40}; do
    echo "Waiting for the public $version tarball ($attempt/40)"
    sleep 15
    status=$(registry_status "$url" "$archive")
    [[ $status == 404 ]] || break
  done
fi
[[ $status == 200 ]] || { echo "npm returned HTTP $status for $version" >&2; exit 1; }
cmp "$dir/ui-verifier.tgz" "$archive" ||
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
