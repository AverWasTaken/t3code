#!/usr/bin/env bash
# Runs the scripts in peeps-push.yml and the merge scripts against throwaway repositories (no network).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export BRANCH=peeps ORIGIN_URL="$dir/remote" UPSTREAM_URL="$dir/upstream" RUNNER_TEMP="$dir/runner-temp"
fails=0
check() { if [[ "$2" == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: wanted '$3', got '$2'"; fails=1; fi; }
commit() { printf '%s\n' "$3" > "$1/$2"; git -C "$1" add -A; git -C "$1" commit -qm "$3"; git -C "$1" rev-parse HEAD; }

# The run: block of a step in peeps-push.yml.
step() {
  awk -v id="      - id: $1" '$0 == id { in_step = 1; next }
    in_step && /^      - / { exit }
    in_step && in_run { sub(/^          /, ""); print }
    in_step && /^        run: \|$/ { in_run = 1 }' "$here/../../.github/workflows/peeps-push.yml"
}
step verify > "$dir/verify.sh"; step push > "$dir/push.sh"
[[ -s "$dir/verify.sh" && -s "$dir/push.sh" ]] || { echo "FAIL could not read peeps-push.yml"; exit 1; }

# upstream, a peeps fork of it, a runner, and a person pushing to peeps.
setup() {
  rm -rf "$dir"/{remote,upstream,seed,up,runner,person}
  git init -q --bare -b main "$dir/upstream"; git init -q --bare -b peeps "$dir/remote"; git init -q -b main "$dir/seed"
  mkdir -p "$dir/seed/.github/workflows" "$dir/seed/apps/web"
  printf 'one\n' > "$dir/seed/pnpm-lock.yaml"; commit "$dir/seed" a.txt base > /dev/null
  git -C "$dir/seed" push -q "$dir/upstream" main
  mkdir "$dir/seed/peeps"; commit "$dir/seed" peeps/x.sh ours > /dev/null; commit "$dir/seed" .github/workflows/peeps-push.yml ours > /dev/null
  git -C "$dir/seed" push -q "$dir/remote" main:peeps
  git clone -q "$dir/upstream" "$dir/up"; git clone -q "$dir/remote" "$dir/person"
  git clone -q "$dir/remote" "$dir/runner"; git -C "$dir/runner" checkout -q --detach; git -C "$dir/runner" remote add upstream "$dir/upstream"
  base="$(tip)"
}
upstream() { mkdir -p "$(dirname "$dir/up/$1")"; commit "$dir/up" "$1" "$2" > /dev/null; git -C "$dir/up" push -q origin main; }
person() { commit "$dir/person" "$1" "$2" > /dev/null; git -C "$dir/person" push -q origin peeps; }
tip() { git -C "$dir/remote" rev-parse peeps; }
run() { : > "$dir/out"; rc=0; (cd "$dir/runner" && GITHUB_OUTPUT="$dir/out" "$@") > "$dir/log" 2>&1 || rc=$?; }
amend() { git -C "$dir/runner" add -A; git -C "$dir/runner" commit -q --amend --no-edit; }
# The merge job, up to the commit.
merge() {
  git -C "$dir/runner" fetch -q upstream main; up="$(git -C "$dir/runner" rev-parse FETCH_HEAD)"
  run bash "$here/merge-upstream.sh" "$up"
  grep -q status=merged "$dir/out"; git -C "$dir/runner" commit -q --no-edit; tested
}
tested() { merged="$(git -C "$dir/runner" rev-parse HEAD)"; }
remerge() { git -C "$dir/runner" fetch -q origin peeps; run bash "$here/remerge.sh" "$(git -C "$dir/runner" rev-parse FETCH_HEAD)"; tested; }
bundle() {
  rm -rf "$RUNNER_TEMP"; mkdir -p "$RUNNER_TEMP/bundle"
  git -C "$dir/runner" bundle create -q "$RUNNER_TEMP/bundle/merge.bundle" HEAD "^$base" "^$up"
  digest="$(sha256sum "$RUNNER_TEMP/bundle/merge.bundle" | cut -d' ' -f1)"
}
verify() { MERGED_SHA="$merged" BUNDLE_SHA256="$digest" run bash "$dir/verify.sh"; }
push() { MERGED_SHA="$merged" PUSH_TOKEN=x PUSH_KEY="" PUSH_URL="" run bash "$dir/push.sh"; }
# Everything the push job does. $1 = wanted refusal, as it is printed.
refuse() {
  local before; before="$(tip)"
  bundle; verify
  check "$1" "$rc $(grep -c -e checked -e moved "$dir/out") $(grep -oF "$2" "$dir/log") $(tip)" "1 0 $2 $before"
}

setup; upstream up.txt new; merge; bundle; verify
check "merge passes the check" "$rc $(tr '\n' ' ' < "$dir/out")" "0 upstream_sha=$up checked=true "
push
check "peeps did not move: pushed" "$rc $(cat "$dir/out") $(tip)" "0 sha=$merged $merged"

setup; upstream up.txt new; merge; person b.txt theirs; before="$(tip)"; bundle; verify
check "peeps moved before the check: says so" "$rc $(tr '\n' ' ' < "$dir/out")" "0 upstream_sha=$up moved=true "
remerge
check "new tip merged in" "$rc $(cat "$dir/out")" "0 status=merged"
bundle; verify
check "second merge passes the check" "$rc $(tr '\n' ' ' < "$dir/out")" "0 upstream_sha=$up checked=true "
person c.txt again; push
check "moved between check and push: says so, changes nothing" "$rc $(cat "$dir/out") $(git -C "$dir/remote" ls-tree --name-only peeps | grep -c up.txt || true)" "0 moved=true 0"
remerge; bundle; verify; push
check "then pushed with everyone's work" "$rc $(tip) $(git -C "$dir/remote" ls-tree --name-only peeps | tr '\n' ' ')" "0 $merged .github a.txt b.txt c.txt peeps pnpm-lock.yaml up.txt "

setup; upstream up.txt new; merge; person up.txt clash; before="$(tip)"; remerge
check "conflict with the new tip: stops, names the file" "$rc $(tr '\n' ' ' < "$dir/out")" "1 status=conflict conflicts=up.txt "
check "conflict with the new tip: peeps untouched, runner clean" "$(tip) $(git -C "$dir/runner" status --porcelain)" "$before "

setup; upstream up.txt new; merge; bundle; verify
printf '#!/bin/sh\nexit 1\n' > "$dir/remote/hooks/pre-receive"; chmod +x "$dir/remote/hooks/pre-receive"; push
check "refused for another reason: fails" "$rc $(cat "$dir/out")" "1 "

setup; person pnpm-lock.yaml ours; git -C "$dir/runner" fetch -q origin peeps; git -C "$dir/runner" checkout -q FETCH_HEAD; base="$(tip)"
upstream pnpm-lock.yaml theirs; upstream up.txt new; merge; echo regenerated > "$dir/runner/pnpm-lock.yaml"; amend; tested; bundle; verify
check "regenerated lockfile after a conflict: passes" "$rc $(grep checked "$dir/out")" "0 checked=true"
rm "$dir/runner/pnpm-lock.yaml"; ln -s /etc/passwd "$dir/runner/pnpm-lock.yaml"; amend; tested
refuse "lockfile turned into a symlink" "pnpm-lock.yaml is not a plain file"

setup; upstream up.txt new; merge; echo changed > "$dir/runner/pnpm-lock.yaml"; amend; tested
refuse "lockfile changed without a conflict" "is not the plain merge of its parents"

setup; upstream up.txt new; merge; echo evil > "$dir/runner/a.txt"; amend; tested
refuse "changed file" "is not the plain merge of its parents"

setup; upstream up.txt new; merge; echo evil > "$dir/runner/.github/workflows/evil.yml"; amend; tested
refuse "added workflow" "is not the plain merge of its parents"

setup; upstream up.txt new; merge; commit "$dir/runner" evil.txt evil > /dev/null; git -C "$dir/runner" commit -q --amend -m evil -m "[skip ci]"; tested
refuse "commit on top" "does not have two parents"

setup; upstream up.txt new; merge; git -C "$dir/runner" commit -q --amend -m "no marker"; tested
refuse "message without [skip ci]" "lacks [skip ci]"

setup; upstream a.txt theirs; person a.txt ours; git -C "$dir/runner" fetch -q origin peeps; git -C "$dir/runner" checkout -q FETCH_HEAD; base="$(tip)"
git -C "$dir/runner" fetch -q upstream main; up="$(git -C "$dir/runner" rev-parse FETCH_HEAD)"
git -C "$dir/runner" merge -q "$up" > /dev/null || true
echo mixed > "$dir/runner/a.txt"; git -C "$dir/runner" add -A; git -C "$dir/runner" commit -qm resolved -m "[skip ci]"; tested
refuse "hand-resolved conflict" "a conflict in a file that isn't generated"

setup; git -C "$dir/up" checkout -q -b side; commit "$dir/up" side.txt side > /dev/null; git -C "$dir/up" push -q origin side
git -C "$dir/runner" fetch -q upstream side; up="$(git -C "$dir/runner" rev-parse FETCH_HEAD)"
git -C "$dir/runner" merge -q --no-ff -m x -m "[skip ci]" "$up"; tested
refuse "parent that is not on upstream main" "is on neither upstream main nor peeps"

setup; upstream up.txt new; git -C "$dir/runner" fetch -q upstream main; up="$(git -C "$dir/runner" rev-parse FETCH_HEAD)"
commit "$dir/runner" evil.txt evil > /dev/null; git -C "$dir/runner" merge -q --no-ff -m x -m "[skip ci]" "$up"; tested
refuse "parent that was never on peeps" "was never on peeps"

setup; upstream .github/workflows/evil.yml new; upstream .github/workflows/peeps-evil.yml new; upstream up.txt new; merge; bundle; verify; push
check "workflows upstream adds are left out" "$rc $(git -C "$dir/remote" ls-tree -r --name-only peeps .github | tr '\n' ' ')$(tip)" "0 .github/workflows/peeps-push.yml $merged"
upstream .github/workflows/evil.yml changed; merge; base="$(tip)"; bundle; verify; push
check "later edits to them too" "$rc $(git -C "$dir/remote" ls-tree -r --name-only peeps .github | tr '\n' ' ')$(tip)" "0 .github/workflows/peeps-push.yml $merged"
setup; upstream .github/workflows/evil.yml new; merge
git -C "$dir/runner" checkout -q "$up" -- .github/workflows/evil.yml; amend; tested
refuse "a workflow upstream adds, kept" "it adds a workflow file"
setup; mkdir -p "$dir/up/.github/workflows"; upstream .github/workflows/old.yml old; git -C "$dir/person" pull -q --no-rebase --no-edit "$dir/upstream" main; git -C "$dir/person" push -q origin peeps
base="$(tip)"; git -C "$dir/runner" fetch -q origin peeps; git -C "$dir/runner" checkout -q FETCH_HEAD
git -C "$dir/up" mv .github/workflows/old.yml .github/workflows/renamed.yml; upstream up.txt new; merge; bundle; verify
check "a workflow upstream renames is left out" "$rc $(git -C "$dir/runner" ls-tree -r --name-only HEAD .github | tr '\n' ' ')" "0 .github/workflows/peeps-push.yml "

setup; upstream up.txt new; merge
printf 'tree %s\nparent %s\nparent %s\nauthor t <t@t> 1 +0000\ncommitter t <t@t> 1 +0000\nencoding UTF-7\n\n+AFs-skip ci+AF0-\n' "$(git -C "$dir/runner" rev-parse 'HEAD^{tree}')" "$base" "$up" > "$dir/raw"
git -C "$dir/runner" checkout -q "$(git -C "$dir/runner" hash-object -t commit -w "$dir/raw")"; tested
refuse "[skip ci] hidden behind an encoding" "the commit has an encoding"
raw="$(cat "$dir/raw")"
{ printf '%s\n' "${raw%%encoding*}" | sed '/^$/d'; echo '[skip ci]'; printf '\nno marker\n'; } > "$dir/raw"
git -C "$dir/runner" checkout -q "$(git -C "$dir/runner" hash-object --literally -t commit -w "$dir/raw")"; tested
refuse "[skip ci] as a header" "lacks [skip ci]"
{ printf '%s\n' "${raw%%encoding*}" | sed '/^$/d'; echo 'encoding UTF-7'; seq 200000 | sed 's/^/x-pad /'; printf '\n[skip ci]\n'; } > "$dir/raw"
git -C "$dir/runner" checkout -q "$(git -C "$dir/runner" hash-object --literally -t commit -w "$dir/raw")"; tested
refuse "an encoding above a long header" "the commit has an encoding"

setup; upstream peeps/evil.sh new; merge
refuse "upstream adds a peeps script" "upstream changes Peeps' own scripts or workflows"

setup; upstream up.txt new; merge; bundle; digest="${digest/[0-9]/a}"; digest="${digest//0/1}"; verify
check "other digest" "$rc $(grep -oF 'the bundle digest differs' "$dir/log")" "1 the bundle digest differs"
bundle; good="$merged"; merged="$base"; verify
check "other commit in the bundle" "$rc $(grep -oF 'the bundle holds another commit' "$dir/log")" "1 the bundle holds another commit"
bundle; merged="$good; touch $dir/injected"; verify
check "malformed commit id" "$rc $([[ -e "$dir/injected" ]] && echo ran)" "1 "
exit "$fails"
