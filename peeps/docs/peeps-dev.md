# Peeps Dev: how it works and what it leans on upstream

Peeps Dev is the test copy for Windows in `peeps/dev/`. How to use it: [peeps/README.md](../README.md).

## Parts

| file                                         | does                                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `install.ps1`                                | downloads the launcher files, adds the Start Menu entries. Its file list must match `peeps/dev/`          |
| `launcher.ps1`                               | the window. Starts the engine, shows `state/status.json`, sends commands as JSON lines on stdin           |
| `engine/engine.ts`                           | set up, run, check the branch every 40 s, switch versions, copy bots                                      |
| `engine/git.ts`                              | clone, build commits, checkout. `engine/app.ts` builds and runs the app                                   |
| `engine/restart.ts`, `terminals.ps1`         | may an update restart the app now? `web/badge.js` shows the bar                                           |
| `engine/history.ts`                          | logs of the last ten runs, how it closed last time                                                        |
| `get-tools.ps1`, `stop.ps1`, `uninstall.ps1` | Node (nodejs.org, SHA-256 checked) and MinGit (pinned hash) when needed; end leftovers; remove everything |

Everything lives in `%USERPROFILE%\peeps-dev` (code, tools, caches, logs), `%USERPROFILE%\.peeps-dev` (the home folder,
so `T3CODE_HOME`) and `%APPDATA%\peeps-dev` (Electron profile and single-instance lock, upstream's dev name after the
brand edit). Nothing is shared with an installed Peeps (`.peeps`, `%APPDATA%\peeps`). The app registers `peeps-dev://`
under `HKCU\Software\Classes` by itself; the uninstaller takes that back. The launcher updates its own files from
`peeps`, never from a version being tried, and uses them at the next start.

## Build commits

The branch keeps upstream's files unbranded, and branding the app folder in place would make it look edited. So the engine makes a
local commit per branch commit (`Peeps Dev build of <sha>`): the branch commit, plus `brand.ts` run on a temporary copy of
the files it touches, plus the icon and badge from `engine/devBrand.ts`. The app folder sits detached on that commit.
Same input gives the same commit, git writes only files that really changed (so hot reload stays small), and `git status`
is empty unless a person edited something, in which case updates stop. The one exception is
`apps/web/src/routeTree.gen.ts`: it is generated, the dev server rewrites it, and edits to it are put back. These commits are never pushed.

## Updates

`engine/classify.ts` sorts the changed files: `apps/web/src`, `public` and `index.html` hot reload; docs, tests, CI and the phone
app do nothing; the rest restarts the app. Dependencies are installed again when the lockfile, workspace file, patches
or root `package.json` changed. After a change the engine asks Vite for the changed screens (a file that does not
compile answers 500) and, after a restart, waits for the server to listen. If that fails it goes back to the version
before. A broken version is skipped for good, anything else (network, a timeout) is tried again after 10 minutes. It does not catch a screen that compiles and then breaks while running.

At start it fetches first (20 s at most) and moves to the newest version before the app opens. While the app runs, an
update that needs a restart is held: the app stays on its version, and the bar in the app and the launcher window offer
"Restart now" and "Later" (an hour). It restarts by itself only when all of this is true for a 30-second countdown:

- the launcher reports that the app's window has not been used for 5 minutes (no key or mouse while it was in front, and
  leaving it counts as use). No report means in use.
- the app's database (`userdata/statev2.sqlite`, read only) has no unfinished run and no background task. A database that
  cannot be read means busy.
- `terminals.ps1` finds no shell inside the app with a program running in it. A command that runs inside PowerShell itself
  (a copy, a script loop) is not seen. WSL and Git Bash may always count as busy.
- no restart for that version has failed before.

The bar asks the engine over HTTP on 127.0.0.1, with a random key from `version.json`. Switching versions by hand still
restarts right away. If the app closes by itself nothing opens it again until someone presses "Open again".

## Logs

`logs/` holds the run that is open, `logs/older/<when>/` the nine before it, at most 512 KB per file. Kept app logs
hold only log lines up to the first quote or bracket, error names and stack frames, to keep chats out; the raw `app.log`
goes at the next start.
`state/history.json` lists the last opens and closes with their reason and exit code. A run that never said how it closed
counts as stopped unexpectedly. The `pwsh.exe` ENOENT warnings in `app.log` are harmless: upstream tries PowerShell 7
first and then uses Windows PowerShell.

Only branches of this repository are offered, and only pull requests from them, because a version that is being tried
runs on the tester's PC.

## What it leans on upstream (merge risk)

No upstream file is edited. If one of these moves, Peeps Dev needs a change; the brand gate does not check them.

- `apps/web/index.html` has one `  </head>` line, and `assets/dev/blueprint-windows.ico` exists (both optional: without them
  there is no badge or icon).
- Building: `vp pack` in `apps/server` and `apps/desktop`, `apps/desktop/scripts/build-preview-annotation-css.mjs`,
  `apps/desktop/scripts/ensure-electron-runtime.mjs`.
- Running: `vp dev` in `apps/web` and Electron on `apps/desktop/dist-electron/main.cjs`, with the variables
  `createDevRunnerEnv` in `scripts/dev-runner.ts` sets for `dev:desktop`. `vp run dev:desktop` itself is not used because its
  `t3#build` builds the whole web client for production on every start (42 s on the test PC, against 10 s).
- The run statuses in `orchestration_v2_projection_runs` and `pendingBackgroundTasks` in
  `orchestration_v2_projection_provider_threads`. If they move, Peeps Dev stops restarting by itself and only shows the bar.
- The dev app exits with code 75 when a setting needs a restart (`DesktopLifecycle.ts`). The engine opens it again, once a
  minute at most.
- Closing the last window quits the app. Peeps' own tray is for the packaged app only; set `PEEPS_BACKGROUND_TEST=1` to try it
  here, and the launcher then sees no exit on close.
- The server says "backend exited unexpectedly" in the desktop log when it crashes.
- `project add --title --base-dir` registers a copied bot.

Tests: `node --test peeps/dev/engine/engine.test.ts` (also in the PR check).
