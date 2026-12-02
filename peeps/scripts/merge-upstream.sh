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
# Workflow files upstream adds are left out, so none of them is ever live in the fork (one could ask
# for the push key or a write token). Later upstream edits to them are left out too.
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

# $1 is in none of peeps' own commits: upstream added it, now or in an earlier merge.
new_workflow() { [[ "$1" == .github/workflows/* && -z "$(git ls-tree HEAD -- "$1")" ]]; }
drop_new_workflows() {
  local file
  while IFS= read -r -d '' file; do
    echo "leaving out ${file}"
    git rm -q -f -- "$file"
  done < <(git diff -z --cached --no-renames --diff-filter=A --name-only HEAD -- .github/workflows)
}

short="$(git rev-parse --short=12 "$upstream_sha")"
if git merge --no-ff --no-commit --no-edit "$upstream_sha" \
  -m "merge upstream main (${short}) into peeps" -m "[skip ci]"; then
  drop_new_workflows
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
generated=()
dropped=()
for file in "${conflicted[@]}"; do
  if new_workflow "$file"; then
    dropped+=("$file")
    continue
  fi
  case "$file" in
    pnpm-lock.yaml) regen_lockfile=true; generated+=("$file") ;;
    */routeTree.gen.ts) regen_routes+=("$file"); generated+=("$file") ;;
    *) others+=("$file") ;;
  esac
done

others_and_generated=("${others[@]}" "${generated[@]}")
echo "conflicts=${others_and_generated[*]}" >> "$out"
if [[ ${#others[@]} -gt 0 ]]; then
  git merge --abort
  echo "status=conflict" >> "$out"
  echo "regen_lockfile=false" >> "$out"
  echo "regen_routes=" >> "$out"
  exit 0
fi

for file in "${dropped[@]}"; do
  echo "leaving out ${file}"
  git rm -q -f -- "$file"
done
drop_new_workflows
for file in "${generated[@]}"; do
  git checkout --theirs -- "$file"
  git add -- "$file"
done
echo "status=merged" >> "$out"
echo "regen_lockfile=${regen_lockfile}" >> "$out"
echo "regen_routes=${regen_routes[*]}" >> "$out"
