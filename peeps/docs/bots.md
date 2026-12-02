# Bots: how they are built and where they touch upstream

A bot is a T3 project whose folder sits in the machine's bots folder, next to its managed projects folder:
`dirname(newProjectsRoot)/bots/<slug>` (`~/.peeps/bots/sunny` on a Peeps machine, `~/.t3/bots/sunny` on a plain T3
server). `newProjectsRoot` comes from the server config, so the client builds the path without a probe.

Everything is client code in `apps/web/src/components/peeps/`; there is no Peeps server code.

## The bot folder (the files are the source of truth)

| file                                 | written by                                      | read by                                                                                                                 |
| ------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `bot.json`                           | the app (name, face, model, main thread id)     | the app; written last, so a half-made folder is not a bot                                                               |
| `SOUL.md`                            | create flow, the bot page's Settings, the owner | the bot, every task (first paragraph = what it is for)                                                                  |
| `AGENTS.md`                          | create flow                                     | Codex directly; Claude through `CLAUDE.md`                                                                              |
| `CLAUDE.md`                          | create flow (`@AGENTS.md @SOUL.md @MEMORY.md`)  | Claude, when a session starts                                                                                           |
| `MEMORY.md`, `memory/`               | the bot                                         | the bot (AGENTS.md tells it to re-read MEMORY.md at the start of each task, because a Claude session outlives one turn) |
| `.claude/skills/`, `.agents/skills/` | templates                                       | Claude / Codex                                                                                                          |

The app re-reads `bot.json` when a bot page opens, and keeps asking every 10 seconds while a folder in the bots
folder has none yet (another client may be creating that bot). Editing the files by hand is supported: a broken face falls back
to one made from the bot id, a broken model falls back to the machine's default.

## What reuses T3

- Creating: `projects.mutate` `project.create` (with `createWorkspaceRootIfMissing`), `projects.writeFile`,
  `orchestration.dispatchCommand` `thread.create`. Folder clashes are checked with `filesystem.getMetadata`, and a
  folder that already exists is never reused, so an old bot's memory is never overwritten.
- Removing: the bot page's Settings deletes its scheduled tasks and unregisters its project (`project.delete`,
  `force`), which drops its threads from Peeps. The folder stays on disk. A create that fails after the project exists
  unregisters it again, so no hidden half-made bot is left behind.
- Chat: the bot's main thread, shown with T3's own `ChatView` in embedded mode (the pattern workflow panes use). The
  bot has T3's `t3-code` MCP tools like any thread.
- Schedule: one upstream scheduled task per bot, `threadMode: "new_thread"`, `workspaceStrategy: root`, runtime mode
  `auto` (falls back to the most hands-off mode the provider supports, with a warning). Fixed times use the server's
  clock; the panel shows the zone from the `scheduledTasks.subscribe` stream.
- Mood: derived from the bot's threads with T3's `resolveSidebarThreadStatus` (pending approval or question = needs
  you, running turn = working, failed newest run = stuck, finished in the last 10 minutes = done) and the machine's
  connection (disconnected = offline).

## Faces that move

Faces animate by mood (`faces/faceMotion.ts`, `faces/faceClock.ts`), but upstream's rule is no continuously repainting
animations. So motion is event driven: a blink, glance, scan or hop runs as a short tween, then nothing paints until the
next cue. One shared clock runs a single frame loop only while a face is mid-tween, skips faces that are off screen,
`still` or in a hidden tab, and keeps a page-wide budget: at most two faces move at once and the page rests for four
times the length of each burst (a bot that needs you may hop during the rest). Small faces paint every other frame and
do not glance. Measured: three working faces at 48 px plus three at 34 px use about 19% of frames, eight idle sidebar
faces about 15%. Reduced motion turns all of it off; moods still change the pose. The preview's breathing and sway
loops are left out for the same reason.

## Hooks in upstream files (merge risk)

Six lines in three upstream files. `peeps/scripts/check-hooks.ts` lists them and fails the daily merge gate and the PR
check if one is missing. Churn is November 2026, measured with `git log -L`.

| file                                                 | line                                                                                                                                     | why                                                                                              | churn                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------- |
| `apps/web/src/components/Sidebar.tsx`                | `import { PeepsBotsSection, usePeepsVisibleThreadShells } from "./peeps/PeepsBotsSection";` (after the `./sidebar/SidebarChrome` import) | the section and the thread filter                                                                | import lines: 1 day  |
| `apps/web/src/components/Sidebar.tsx`                | `<PeepsBotsSection />` (between `<SidebarChromeHeader … />` and `<SidebarContent`)                                                       | Bots section at the top of the sidebar                                                           | render lines: 2 days |
| `apps/web/src/components/Sidebar.tsx`                | `const threads = usePeepsVisibleThreadShells(useQuietThreadShells());`                                                                   | bot chats and scheduled-run threads stay out of the normal thread list (the bot page lists them) | 0 days               |
| `apps/web/src/hooks/useSidebarProjectGroups.ts`      | `import { usePeepsVisibleProjects } from "../components/peeps/PeepsBotsSection";`                                                        | the project filter                                                                               | file: 1 day          |
| `apps/web/src/hooks/useSidebarProjectGroups.ts`      | `const projects = usePeepsVisibleProjects(useProjects());`                                                                               | bot folders stay out of the normal project list                                                  | 0 days               |
| `apps/web/src/components/sidebar/mainAppLocation.ts` | `pathname === "/bots" \|\|` (in `isSidebarUtilityPage`)                                                                                  | `/bots` behaves like `/workflows`                                                                | function: 6 days     |

`apps/web/src/routeTree.gen.ts` also changes (two new routes). It is generated; the daily merge regenerates it on a
conflict.

New English strings use `msg()`/`gt()` like upstream, but the translation catalogs are not regenerated: other
languages show English for bot screens, and the catalogs (changed upstream on about half the days) stay untouched.

If a hook goes missing after a merge: put the line back at the spot in the table, run
`node peeps/scripts/check-hooks.ts`, then the web typecheck.
