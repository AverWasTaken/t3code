#!/usr/bin/env bash
# Publishes a Peeps release with the files in <dir> (called by peeps-release.yml, job "publish").
#
#   peeps/scripts/publish-release.sh <dir>
#
# Env: GH_TOKEN GITHUB_REPOSITORY GITHUB_RUN_ID GITHUB_SERVER_URL CHANNEL VERSION TAG
#      RELEASE_NAME SOURCE_SHA UPSTREAM_SHA
#
# The tag points at a fresh parentless commit holding only BUILD_INFO.txt, dated now: GitHub
# lists releases (and the releases.atom feed the desktop updater reads) by the tag commit's
# date, and a commit with no workflow files may be created with GITHUB_TOKEN.
# Nothing is ever deleted or force-moved. A re-run finishes a draft left by an earlier attempt.
set -euo pipefail

dir="${1:?usage: publish-release.sh <dir>}"
repo="$GITHUB_REPOSITORY"
run_url="${GITHUB_SERVER_URL}/${repo}/actions/runs/${GITHUB_RUN_ID}"
marker="<!-- peeps-build: channel=${CHANNEL} source=${SOURCE_SHA} -->"

shopt -s nullglob
installers=("$dir"/*.exe)
servers=("$dir"/*.tar.gz)
installer="$(basename "${installers[0]:-missing}")"
server="$(basename "${servers[0]:-missing}")"

notes="$RUNNER_TEMP/release-notes.md"
{
  if [[ "$CHANNEL" == "stable" ]]; then
    echo "weekly stable build of Peeps, promoted from the newest nightly that passed the daily checks."
  else
    echo "nightly build of Peeps from today's upstream merge."
  fi
  echo
  echo "Peeps is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). it isn't made or supported by T3 Tools."
  echo
  echo "| file | what it is |"
  echo "|---|---|"
  echo "| \`${installer}\` | Windows x64 installer |"
  echo "| \`${server}\` | Linux x64 server |"
  echo "| \`SHA256SUMS\` | checksums |"
  echo
  echo "the Windows installer isn't signed. Windows will show \"Windows protected your PC\" the first time: click **More info**, then **Run anyway**. after that, the app updates itself from this page."
  echo
  echo "- version: \`${VERSION}\`"
  echo "- built from: [\`${SOURCE_SHA:0:12}\`](https://github.com/${repo}/commit/${SOURCE_SHA})"
  if [[ "$UPSTREAM_SHA" =~ ^[0-9a-f]{40}$ ]]; then
    echo "- upstream: [\`${UPSTREAM_SHA:0:12}\`](https://github.com/pingdotgg/t3code/commit/${UPSTREAM_SHA})"
  fi
  echo "- run: ${run_url}"
  echo
  echo "$marker"
} > "$notes"

state=""
if out="$(gh release view "$TAG" --repo "$repo" --json isDraft --jq .isDraft 2>"$RUNNER_TEMP/view.err")"; then
  state="$out"
elif ! grep -q "release not found" "$RUNNER_TEMP/view.err"; then
  cat "$RUNNER_TEMP/view.err" >&2
  echo "::error::could not check whether ${TAG} exists"
  exit 1
fi

if [[ "$state" == "false" ]]; then
  echo "::error::${TAG} is already published. start a new run instead of re-running this one."
  exit 1
fi

if ! gh api "repos/${repo}/git/ref/tags/${TAG}" --silent 2>/dev/null; then
  info="$(printf 'version=%s\nchannel=%s\nsource=%s@%s\nupstream=pingdotgg/t3code@%s\nrun=%s\n' \
    "$VERSION" "$CHANNEL" "$repo" "$SOURCE_SHA" "$UPSTREAM_SHA" "$run_url")"
  tree_sha="$(jq -n --arg content "$info" \
    '{tree: [{path: "BUILD_INFO.txt", mode: "100644", type: "blob", content: $content}]}' |
    gh api "repos/${repo}/git/trees" --input - --jq .sha)"
  commit_sha="$(jq -n --arg tree "$tree_sha" --arg message "Peeps ${VERSION}" \
    '{tree: $tree, parents: [], message: $message}' |
    gh api "repos/${repo}/git/commits" --input - --jq .sha)"
  gh api "repos/${repo}/git/refs" -f ref="refs/tags/${TAG}" -f sha="$commit_sha" --jq .ref
fi

flags=()
if [[ "$CHANNEL" == "stable" ]]; then
  flags+=(--latest)
else
  flags+=(--prerelease --latest=false)
fi

if [[ "$state" == "true" ]]; then
  echo "finishing draft ${TAG} left by an earlier attempt"
  gh release upload "$TAG" "$dir"/* --repo "$repo" --clobber
  gh release edit "$TAG" --repo "$repo" --title "$RELEASE_NAME" --notes-file "$notes" "${flags[@]}" --draft=false
else
  # Created as a draft first so a half-uploaded release is never visible to updaters.
  gh release create "$TAG" "$dir"/* --repo "$repo" --verify-tag --draft \
    --title "$RELEASE_NAME" --notes-file "$notes" "${flags[@]}"
  gh release edit "$TAG" --repo "$repo" --draft=false "${flags[@]}"
fi

url="${GITHUB_SERVER_URL}/${repo}/releases/tag/${TAG}"
echo "### published [${TAG}](${url})" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "$url"
