#!/usr/bin/env bash
# Reports a daily upstream merge run (called by peeps-upstream-merge.yml, job "report").
#
# Blocked run (conflict, failed check, failed nightly build):
#   - opens one issue labelled $LABEL, or updates the open one (body = latest state, plus a
#     comment when the upstream commit or the failing step changed)
#   - sends repository_dispatch "peeps-upstream-conflict" with the details, so a fixer can
#     pick it up (payload documented in peeps/docs/upstream-merge.md)
# Green run: closes the open issue, if any.
#
# Env: GH_TOKEN GITHUB_REPOSITORY MERGE_RESULT TEST_SERVER_RESULT TEST_WEB_RESULT PUSH_RESULT
#      NIGHTLY_RESULT STATUS CONFLICTS FAILED_STEP RETRY_FAILED_STEP PEEPS_MOVED
#      UPSTREAM_SHA UPSTREAM_REPO BASE_SHA RUN_URL LABEL PEEPS_BRANCH
set -euo pipefail

repo="$GITHUB_REPOSITORY"
label="${LABEL:-upstream-conflict}"
branch="${PEEPS_BRANCH:-peeps}"
upstream_repo="${UPSTREAM_REPO:-pingdotgg/t3code}"

# A job that hits its timeout ends "cancelled", not "failure"; both count as blocked.
bad() { [[ "$1" == "failure" || "$1" == "cancelled" ]]; }
kind=""
if bad "$MERGE_RESULT"; then
  if [[ "${STATUS:-}" == "conflict" ]]; then kind=conflict; else kind=check-failed; fi
  [[ "$MERGE_RESULT" == "cancelled" && -z "${FAILED_STEP:-}" ]] && FAILED_STEP="merge job cancelled or timed out"
elif bad "${TEST_SERVER_RESULT:-}"; then
  kind=check-failed; FAILED_STEP="unit tests (server)"
elif bad "${TEST_WEB_RESULT:-}"; then
  kind=check-failed; FAILED_STEP="unit tests (web)"
elif [[ "${STATUS:-}" == "merged" && "${PUSH_RESULT:-}" != "success" ]]; then
  kind=check-failed
  if [[ -n "${RETRY_FAILED_STEP:-}" ]]; then
    FAILED_STEP="$RETRY_FAILED_STEP"
    if [[ "$FAILED_STEP" == *"merge (conflict)" ]]; then kind=conflict; fi
  elif [[ "${PEEPS_MOVED:-}" == "true" ]]; then
    FAILED_STEP="push (${branch} moved during both retries)"
  else
    FAILED_STEP="push"
  fi
elif [[ "$MERGE_RESULT" == "success" ]] && bad "${NIGHTLY_RESULT:-}"; then
  kind=build-failed
  FAILED_STEP="nightly build"
fi

open_issue="$(gh issue list --repo "$repo" --label "$label" --state open --limit 1 --json number --jq '.[0].number // empty' 2>/dev/null || true)"

if [[ -z "$kind" ]]; then
  if [[ -n "$open_issue" && "$MERGE_RESULT" == "success" ]]; then
    open_body="$(gh issue view "$open_issue" --repo "$repo" --json body --jq .body)"
    if [[ "${PUSH_RESULT:-}" == "success" ]] && ! bad "${NIGHTLY_RESULT:-}"; then
      gh issue close "$open_issue" --repo "$repo" --comment "upstream merged cleanly again in ${RUN_URL}, closing."
    elif [[ "${STATUS:-}" == "up-to-date" && "$open_body" != *"step=nightly build"* ]]; then
      # peeps already has upstream, so a fix PR went in. a failed nightly stays open until one builds.
      gh issue close "$open_issue" --repo "$repo" --comment "\`peeps\` already contains upstream main (${RUN_URL}), closing."
    fi
  fi
  echo "nothing to report (merge: ${MERGE_RESULT}, status: ${STATUS:-}, nightly: ${NIGHTLY_RESULT:-})"
  exit 0
fi

failed_step="${FAILED_STEP:-unknown}"
short_up="${UPSTREAM_SHA:0:12}"
short_base="${BASE_SHA:0:12}"
fix_branch="sync/upstream-$(date -u +%Y%m%d)"
marker="<!-- peeps-merge-state: upstream=${UPSTREAM_SHA} step=${failed_step} -->"

file_list="(none)"
if [[ -n "${CONFLICTS:-}" ]]; then
  file_list="$(printf -- '- `%s`\n' $CONFLICTS)"
fi

case "$kind" in
  conflict) what="upstream main doesn't merge into \`${branch}\` cleanly." ;;
  check-failed) what="upstream main merges, but the result fails a check, so it wasn't pushed." ;;
  build-failed) what="the merge went in, but the nightly build after it failed." ;;
esac

if [[ "$failed_step" == "push retry"*"merge (conflict)" ]]; then
  what="upstream main merged and passed, but \`${branch}\` moved meanwhile and the two don't merge cleanly."
fi

body_file="$(mktemp)"
cat > "$body_file" <<EOF
${what}

\`${branch}\` stays where it was and the last nightly keeps shipping until this is fixed.

| | |
|---|---|
| failing step | ${failed_step} |
| upstream | [\`${short_up}\`](https://github.com/${upstream_repo}/commit/${UPSTREAM_SHA}) |
| ${branch} | [\`${short_base}\`](https://github.com/${repo}/commit/${BASE_SHA}) |
| run | ${RUN_URL} |

conflicting files:

${file_list}

to fix by hand: branch \`${fix_branch}\` off \`${branch}\`, \`git merge --no-commit ${UPSTREAM_SHA}\`, fix, \`git rm -f\` the files upstream adds under \`.github/workflows\`, commit, run \`vp run typecheck\` and the tests, open a PR into \`${branch}\`. the next daily run closes this once a merge goes through.

${marker}
EOF

gh label create "$label" --repo "$repo" --color B60205 \
  --description "daily upstream merge is blocked" >/dev/null 2>&1 || true

title="upstream merge blocked: ${failed_step}"
if [[ -z "$open_issue" ]]; then
  url="$(gh issue create --repo "$repo" --title "$title" --label "$label" --body-file "$body_file")"
  issue_number="${url##*/}"
else
  issue_number="$open_issue"
  old_body="$(gh issue view "$issue_number" --repo "$repo" --json body --jq .body)"
  gh issue edit "$issue_number" --repo "$repo" --title "$title" --body-file "$body_file" >/dev/null
  if [[ "$old_body" != *"$marker"* ]]; then
    gh issue comment "$issue_number" --repo "$repo" \
      --body "still blocked, now at upstream \`${short_up}\` (${failed_step}). ${RUN_URL}" >/dev/null
  fi
fi
issue_url="https://github.com/${repo}/issues/${issue_number}"
echo "issue: ${issue_url}"

# The hook for an automatic fixer. GitHub allows at most 10 top-level keys in client_payload.
conflicts_json="$(printf '%s\n' ${CONFLICTS:-} | jq -R . | jq -s 'map(select(length > 0))')"
jq -n \
  --arg kind "$kind" \
  --arg step "$failed_step" \
  --argjson conflicts "$conflicts_json" \
  --arg up_repo "$upstream_repo" \
  --arg up_sha "${UPSTREAM_SHA:-}" \
  --arg branch "$branch" \
  --arg base "${BASE_SHA:-}" \
  --arg fix "$fix_branch" \
  --argjson issue "$issue_number" \
  --arg issue_url "$issue_url" \
  --arg run "$RUN_URL" \
  '{
    event_type: "peeps-upstream-conflict",
    client_payload: {
      version: 1,
      kind: $kind,
      failed_step: $step,
      conflicts: $conflicts,
      upstream: { repo: $up_repo, branch: "main", sha: $up_sha },
      peeps: { branch: $branch, sha: $base },
      fix_branch: $fix,
      issue: { number: $issue, url: $issue_url },
      run_url: $run
    }
  }' > "$RUNNER_TEMP/dispatch.json"
cat "$RUNNER_TEMP/dispatch.json"
gh api "repos/${repo}/dispatches" --input "$RUNNER_TEMP/dispatch.json"
echo "sent repository_dispatch peeps-upstream-conflict"
