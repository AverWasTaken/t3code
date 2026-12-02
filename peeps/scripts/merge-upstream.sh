#!/usr/bin/env bash
# Merges upstream main into the checked-out peeps branch, without committing.
#
#   peeps/scripts/merge-upstream.sh <upstream-sha>
#
# Writes to $GITHUB_OUTPUT (or stdout):
#   status=up-to-date   upstream is already in peeps; nothing to do
#   status=merged       merge staged (git is mid-merge); run the regeneration the flags ask
#                       for, then `git commit --no-edit`
#   status=conflict     merge aborted; the tree is back to peeps
#   conflicts=<files>   files git could not merge (space separated)
#   regen_lockfile=true|false   pnpm-lock.yaml conflicted and was reset to upstream's copy
#   regen_routes=<files>        generated route trees reset to upstream's copy
#
# Conflicts only in generated files (pnpm-lock.yaml, routeTree.gen.ts) are resolved here by
# taking upstream's file; the caller regenerates it from the merged sources. Any other conflict
# stops the merge: peeps-push.yml recomputes it and lets only generated files differ.
set -euo pipefail

upstream_sha="${1:?usage: merge-upstream.sh <upstream-sha>}"
out="${GITHUB_OUTPUT:-/dev/stdout}"

if git merge-base --is-ancestor "$upstream_sha" HEAD; then
  echo "status=up-to-date" >> "$out"
  exit 0
fi

short="$(git rev-parse --short=12 "$upstream_sha")"
if git merge --no-ff --no-commit --no-edit "$upstream_sha" \
  -m "merge upstream main (${short}) into peeps" -m "[skip ci]"; then
  echo "status=merged" >> "$out"
  echo "conflicts=" >> "$out"
  echo "regen_lockfile=false" >> "$out"
  echo "regen_routes=" >> "$out"
  exit 0
fi

mapfile -t conflicted < <(git diff --name-only --diff-filter=U)
if [[ ${#conflicted[@]} -eq 0 ]]; then
  echo "git stopped without a conflict" >&2
  exit 1
fi

regen_lockfile=false
regen_routes=()
others=()
for file in "${conflicted[@]}"; do
  case "$file" in
    pnpm-lock.yaml) regen_lockfile=true ;;
    */routeTree.gen.ts) regen_routes+=("$file") ;;
    *) others+=("$file") ;;
  esac
done

echo "conflicts=${conflicted[*]}" >> "$out"
if [[ ${#others[@]} -gt 0 ]]; then
  git merge --abort
  echo "status=conflict" >> "$out"
  echo "regen_lockfile=false" >> "$out"
  echo "regen_routes=" >> "$out"
  exit 0
fi

for file in "${conflicted[@]}"; do
  git checkout --theirs -- "$file"
  git add -- "$file"
done
echo "status=merged" >> "$out"
echo "regen_lockfile=${regen_lockfile}" >> "$out"
echo "regen_routes=${regen_routes[*]}" >> "$out"
