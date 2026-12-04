# Daily upstream merge and the fixer hook

`peeps` is upstream `pingdotgg/t3code` `main` plus fork-only files (`peeps/`, `.github/workflows/peeps-*.yml`,
`.github/README.md`, `apps/web/src/components/peeps/`, `apps/web/src/components/ai-elements/`, `apps/desktop/src/peeps/`, `apps/server/src/peeps/`, two `apps/web/src/routes/_chat.bots.*` routes). The Peeps
identity is applied at build time by `peeps/brand/brand.ts`. Bots need a set of one-line hooks inside upstream files, listed with their merge risk in [bots.md](bots.md) and checked by `peeps/scripts/check-hooks.ts`.

## Workflows

| file                       | when                      | what                                                                                                                                                                   |
| -------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peeps-upstream-merge.yml` | daily 06:15 UTC, manual   | merge upstream `main` into `peeps`, check, push, call the nightly build (only with `PEEPS_PUBLISH`)                                                                    |
| `peeps-release.yml`        | called, manual            | build Windows x64 installer + Linux x64 server, publish a release (manual runs can set `publish: false` to keep the files as run artifacts only, for testing a branch) |
| `peeps-push.yml`           | called                    | check a tested merge commit and push it; the only job with the push key                                                                                                |
| `peeps-push-retry.yml`     | called                    | merge a moved `peeps` into a tested merge, check, call `peeps-push.yml`                                                                                                |
| `peeps-stable.yml`         | Mondays 09:00 UTC, manual | rebuild the newest nightly's source as the weekly stable                                                                                                               |
| `peeps-pr-check.yml`       | PRs into `peeps`, manual  | brand check, hooks check, typecheck, package unit tests, Peeps web tests                                                                                               |

**Publishing switch.** Nothing is published unless the repository variable `PEEPS_PUBLISH` is `true` (Settings > Secrets
and variables > Actions > Variables). Without it the daily merge still merges, checks and pushes, but builds no nightly; the
weekly stable does nothing; and a release run builds without publishing. Peeps Dev builds from the branch and needs no
release.

Every other workflow in the repo comes from upstream and is disabled in the fork (`gh workflow disable`). The daily
run disables any new upstream workflow it finds and re-enables its own scheduled workflows (GitHub turns schedules
off after 60 days without activity).

## Merge steps

1. Fetch upstream `main`. If `peeps` already contains it, stop (no build unless `force_build`).
2. `git merge --no-ff`. `peeps/scripts/merge-upstream.sh`:
   - conflicts only in `pnpm-lock.yaml` and/or `*/routeTree.gen.ts`: take upstream's file, then regenerate it
     (`vp install --no-frozen-lockfile`, `vp run --filter @t3tools/web build`) and continue;
   - workflow files `peeps` doesn't have are left out, see [Where the push key is](#where-the-push-key-is);
   - any other conflict: abort, `peeps` untouched. There is no `rerere`: a cached resolution could come from any job
     that ran upstream code, and the push check would refuse it.
3. Gate: `node peeps/brand/brand.ts --check`, `node peeps/scripts/check-hooks.ts`, `peeps/scripts/check-gitlinks.sh`, `vp run typecheck`, typecheck again with the brand applied, unit tests
   (packages + desktop in the merge job; server in 4 and web in 2 parallel shards, which get the merge commit as a git
   bundle artifact).
4. Push `peeps` with the deploy key (secret `PEEPS_PUSH_KEY`; a token in `PEEPS_PUSH_TOKEN` with contents + workflows
   write is used instead if set). `GITHUB_TOKEN` cannot push upstream's workflow-file changes.
   Never forced. If `peeps` moved during the run, `peeps-push-retry.yml` merges the new tip into the tested result, runs
   the brand check, hooks check, both typechecks and the Peeps web tests again, and pushes; at most twice. A conflict or
   a failed check stops and is reported like any other. See [Where the push key is](#where-the-push-key-is).
5. Switch off any workflow that is not a Peeps one and still active (a backstop, none should be).
6. Call `peeps-release.yml` with `channel: nightly`, only when `PEEPS_PUBLISH` is `true`.

## Where the push key is

Only in `peeps-push.yml`, only in its last step. That job has no checkout, installs nothing and runs nothing from the
repository or its dependencies: one pinned GitHub action to fetch the bundle, then git and ssh from the runner image. The
key goes to `ssh-agent` and is never written to disk.

Every other job runs, or ran next to, code upstream just wrote, so the push job believes none of them. Before the key
step it checks that:

- the bundle has the digest and holds the commit the merge job named (every test shard checked out that same commit);
- the commit is upstream `main` merged into `peeps`, plus at most two newer `peeps` tips merged in, and nothing else;
- git gives the same tree when it redoes each of those merges here. Only `pnpm-lock.yaml` and `routeTree.gen.ts` may
  differ, and only when they conflicted. Their content is not checked then: code that runs in the merge job could write what
  it likes into those two, so look at them when a run says it regenerated them;
- it adds no workflow file. New ones from upstream are left out of the merge, because anything live on `peeps` could ask for
  the key or a write token, also on triggers `[skip ci]` doesn't cover. The ones already there are disabled;
- it is a fast-forward of `peeps` and leaves `peeps/`, `.github/workflows/peeps-*` and `.gitmodules` alone;
- its message has `[skip ci]`, so the push starts no workflow.

`peeps/scripts/push-merge.test.sh` runs those steps against tampered merges.

A refusal (`failed_step` `push`) means a person has to look. If upstream really did add a file under one of the protected
paths, merge by hand through a pull request. Two rare cases come from leaving workflow files out: git can take a left-out
file for a renamed `peeps-*` workflow that looks like it and merge upstream's edits into ours, so in a hand merge check that no
`peeps-*` file changed; and an upstream test can read a workflow file that isn't here, then the test has to be skipped in the
hand merge (don't let the file in).

Other rules for the `peeps-*` workflows:

- every checkout has `persist-credentials: false`. That needs `.gitmodules`: upstream vendors two submodule entries without
  one, and checkout fails on them. `check-gitlinks.sh` stops a merge that brings in another;
- `contents: read` unless a job says otherwise: `publish` (`contents: write`, tag and release), `report` (`contents: write` for
  the dispatch, `issues: write`), `workflows` (`actions: write`, no checkout). None of them runs upstream code, and their
  scripts come from the commit the run started on;
- no secrets outside `peeps-push.yml`. Pull requests, from forks too, get none and only read;
- values reach shell scripts through `env:`, not by `${{ }}` inside `run:` (constants like the shard number aside).

Builds share the Actions cache with the jobs that run upstream code. They run the same code themselves and have no secret.

The push job uses the environment `peeps-push`, which only lets runs on `peeps` in. `PEEPS_PUSH_KEY` is a repository secret for
now: any workflow file pushed to any branch of this repository can ask for it (forks can't). As a secret of that environment
only a workflow that is on `peeps` can, and new ones don't get there without a pull request. The environment's secret wins
over a repository one of the same name, so it can be added first and the repository one deleted after.

## When it is blocked

`peeps` and the last release stay as they are. `peeps/scripts/report-merge.sh`:

- opens one issue labelled `upstream-conflict`, or updates the open one (title `upstream merge blocked: <step>`,
  body = failing step, upstream and peeps commits, run link, conflicting files, how to fix by hand). A comment is
  added when the upstream commit or the failing step changes. The next green run closes it.
- sends `repository_dispatch` with `event_type: peeps-upstream-conflict` to this repository.

`kind` is `conflict` (merge stopped), `check-failed` (merge fine, a check failed, nothing pushed) or `build-failed`
(pushed, but the nightly build failed).

When a push retry stopped, `failed_step` starts with `push retry 1:` or `push retry 2:` (for example `push retry 1: merge
(conflict)`), `peeps.sha` is the newer `peeps` commit it met, and `conflicts` are the files of that merge. `push (peeps moved
during both retries)` means nothing is wrong with the merge; the next run tries again.

### Payload

```json
{
  "event_type": "peeps-upstream-conflict",
  "client_payload": {
    "version": 1,
    "kind": "conflict",
    "failed_step": "merge (conflict)",
    "conflicts": ["apps/web/src/mainAppLocation.ts"],
    "upstream": { "repo": "pingdotgg/t3code", "branch": "main", "sha": "<40 hex>" },
    "peeps": { "branch": "peeps", "sha": "<40 hex, peeps before the merge>" },
    "fix_branch": "sync/upstream-20261202",
    "issue": { "number": 12, "url": "https://github.com/AverWasTaken/t3code/issues/12" },
    "run_url": "https://github.com/AverWasTaken/t3code/actions/runs/<id>"
  }
}
```

`failed_step` is one of: `merge (conflict)`, `brand check`, `peeps hooks check`, `submodule entries check`, `typecheck`, `typecheck (branded)`,
`unit tests (packages)`, `unit tests (server)`, `unit tests (web)`, `push`, `nightly build`, `unknown`.

### Serving the hook

The fixer is not part of this repo yet. Two ways to serve it:

- **A machine (hp, through Orca)**: `repository_dispatch` cannot call out to a machine, so the machine watches for
  it: poll open issues labelled `upstream-conflict` (`gh issue list -R AverWasTaken/t3code -l upstream-conflict
  --json number,body`; the body ends with `<!-- peeps-merge-state: upstream=<sha> step=<step> -->`), or list recent
  dispatch runs once a workflow consumes the event. Or add a small workflow `on: repository_dispatch: types:
  [peeps-upstream-conflict]` that forwards the payload to a webhook on the machine.
- **A GitHub job**: a workflow with `on: repository_dispatch: types: [peeps-upstream-conflict]` reads
  `github.event.client_payload` (needs an API key for the agent, as a repository secret).

What the fixer should do: branch `fix_branch` from `peeps.sha`, `git merge --no-commit upstream.sha`, resolve, `git rm -f` the
workflow files upstream adds (the PR check refuses them, and pushing the branch would start them), commit, run the same gate
(`vp run typecheck`, unit tests, `node peeps/brand/brand.ts --check`), push the branch and open a PR into `peeps`.
`peeps-pr-check.yml` runs on that PR. A PR opened with `GITHUB_TOKEN` needs a person to approve its checks. Once it is
merged, the next daily run finds `peeps` up to date (or merges the rest) and closes the issue. If the fix is a
`brand check` failure, the change belongs in `peeps/brand/brand.ts` (upstream changed a line the brand replaces).

## Versions

`peeps/scripts/version.ts`: nightly `0.0.<S>-nightly.<YYYYMMDD>.<N>`, stable `0.0.<S>`. `S` = last stable + 1, `N` = last
nightly number + 1. The `-nightly.<8 digits>.<n>` shape is what puts a build on the nightly update channel. Peeps stays
on `0.0.x` because this repository also holds the old T3-branded fork nightlies (`0.1.x`, newest
`0.1.12-nightly.20261122.107`), and the desktop updater never downgrades, so an old T3-branded install is never
offered a Peeps build. Moving Peeps to `0.1.13` or higher would offer Peeps to those installs.

The reverse is not covered: if anything else publishes a newer T3-branded nightly here (the old hp pipeline
`~/t3-fork/update-fork.sh` targets this repository), every Peeps nightly install would be offered it and `t3 update`
on Peeps servers would install it. Only the `peeps-*` workflows may publish releases to this repository.
