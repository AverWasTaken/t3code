#!/usr/bin/env bash
# Merges the current peeps tip into a tested upstream merge that could not be pushed because peeps
# moved. The checkout must be on that merge (checkout-merge.sh).
#
#   peeps/scripts/remerge.sh <peeps-tip-sha>
#
# Outputs (GITHUB_OUTPUT): status=merged|conflict, conflicts=<files>. Exit 1 on a conflict: unlike
# the first merge nothing is regenerated here, a person or the fixer looks at it.
set -euo pipefail
tip="${1:?}"
out="${GITHUB_OUTPUT:-/dev/stdout}"

if git merge --no-ff --no-edit "$tip" -m "merge the new peeps tip (${tip:0:12})" -m "[skip ci]"; then
  echo "status=merged" >> "$out"
  git log -1 --format='merged %H %s'
  exit 0
fi
conflicts="$(git diff --name-only --diff-filter=U | tr '\n' ' ')"
git merge --abort || git reset -q --hard
echo "status=conflict" >> "$out"
echo "conflicts=${conflicts% }" >> "$out"
echo "conflicts with the new peeps tip: ${conflicts}" >&2
exit 1
