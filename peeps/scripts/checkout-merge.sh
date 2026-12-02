#!/usr/bin/env bash
# Checks out the daily merge commit from the merge job's bundle (used by the test shards and the
# push retry). The checkout must already contain peeps before the merge (full history, blob:none).
#
#   peeps/scripts/checkout-merge.sh <upstream-sha> <bundle> <merge-sha>
set -euo pipefail
upstream_sha="${1:?}"
bundle="${2:?}"
merge_sha="${3:?}"

git remote get-url upstream >/dev/null 2>&1 ||
  git remote add upstream "https://github.com/${UPSTREAM_REPO:-pingdotgg/t3code}.git"
git fetch -q --filter=blob:none --no-tags upstream "$upstream_sha"
git bundle verify -q "$bundle"
git fetch -q "$bundle" "HEAD:refs/peeps/merge"
test "$(git rev-parse refs/peeps/merge)" = "$merge_sha"
git -c advice.detachedHead=false checkout -q --detach "$merge_sha"
git log -1 --format='checked out %H %s'
