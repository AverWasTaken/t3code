#!/usr/bin/env bash
# Pushes a tested merge commit to peeps. Never forces.
#
#   peeps/scripts/push-merge.sh <merge-sha>
#
# Outputs (GITHUB_OUTPUT): sha=<merge-sha> when pushed, moved=true when peeps has commits the merge
# doesn't (the caller merges them in, checks again and retries). Any other refusal fails.
set -euo pipefail
sha="${1:?}"
branch="${PEEPS_BRANCH:-peeps}"
out="${GITHUB_OUTPUT:-/dev/stdout}"

if git push origin "${sha}:refs/heads/${branch}"; then
  echo "sha=${sha}" >> "$out"
  exit 0
fi
git fetch -q --filter=blob:none --no-tags origin "+refs/heads/${branch}:refs/peeps/tip"
if git merge-base --is-ancestor refs/peeps/tip "$sha"; then
  echo "the push was refused, and not because ${branch} moved" >&2
  exit 1
fi
echo "${branch} moved to $(git rev-parse refs/peeps/tip) while this ran"
echo "moved=true" >> "$out"
