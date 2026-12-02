#!/usr/bin/env bash
# Runs the push and re-merge scripts against throwaway repositories (no network).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
fails=0
check() { if [[ "$2" == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: wanted '$3', got '$2'"; fails=1; fi; }
commit() { printf '%s\n' "$3" > "$1/$2"; git -C "$1" add -A; git -C "$1" commit -qm "$3"; git -C "$1" rev-parse HEAD; }
# A remote with peeps, a runner holding a tested merge, and a person pushing to peeps.
setup() {
  rm -rf "$dir"/*; git init -q --bare -b peeps "$dir/remote"; git init -q -b peeps "$dir/seed"
  commit "$dir/seed" a.txt base >/dev/null; git -C "$dir/seed" push -q "$dir/remote" peeps
  git clone -q "$dir/remote" "$dir/runner"; git clone -q "$dir/remote" "$dir/person"
  git -C "$dir/runner" checkout -q --detach; merged="$(commit "$dir/runner" up.txt upstream)"
}
person() { commit "$dir/person" "$1" "$2" >/dev/null; git -C "$dir/person" push -q origin peeps; }
push() { : > "$dir/out"; rc=0; (cd "$dir/runner" && GITHUB_OUTPUT="$dir/out" bash "$here/push-merge.sh" "$1") >/dev/null 2>&1 || rc=$?; }
remerge() { : > "$dir/out"; rc=0; git -C "$dir/runner" fetch -q origin peeps; (cd "$dir/runner" && GITHUB_OUTPUT="$dir/out" bash "$here/remerge.sh" "$(git -C "$dir/runner" rev-parse FETCH_HEAD)") >/dev/null 2>&1 || rc=$?; }
tip() { git -C "$dir/remote" rev-parse peeps; }

setup; push "$merged"
check "peeps did not move: pushed" "$rc $(cat "$dir/out") $(tip)" "0 sha=$merged $merged"

setup; person b.txt theirs; before="$(tip)"; push "$merged"
check "peeps moved: says so, changes nothing" "$rc $(cat "$dir/out") $(tip)" "0 moved=true $before"
remerge; second="$(git -C "$dir/runner" rev-parse HEAD)"
check "new tip merged in" "$rc $(cat "$dir/out")" "0 status=merged"
person c.txt again; push "$second"
check "moved again: second try says so" "$rc $(cat "$dir/out")" "0 moved=true"
remerge; third="$(git -C "$dir/runner" rev-parse HEAD)"; push "$third"
check "then pushed with everyone's work" "$rc $(tip) $(git -C "$dir/remote" ls-tree --name-only peeps | tr '\n' ' ')" "0 $third a.txt b.txt c.txt up.txt "

setup; person up.txt clash; before="$(tip)"; push "$merged"; remerge
check "conflict: stops, names the file" "$rc $(tr '\n' ' ' < "$dir/out")" "1 status=conflict conflicts=up.txt "
check "conflict: peeps untouched, runner clean" "$(tip) $(git -C "$dir/runner" status --porcelain)" "$before "

setup; printf '#!/bin/sh\nexit 1\n' > "$dir/remote/hooks/pre-receive"; chmod +x "$dir/remote/hooks/pre-receive"; push "$merged"
check "refused for another reason: fails" "$rc $(cat "$dir/out")" "1 "
exit "$fails"
