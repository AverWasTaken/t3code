# Bots: how they are built and where they touch upstream

A bot is a T3 project whose folder sits in the machine's bots folder, next to its managed projects folder:
`dirname(newProjectsRoot)/bots/<slug>` (`~/.peeps/bots/sunny` on this build, `~/.t3/bots/sunny` on a plain T3
server). `newProjectsRoot` comes from the server config, so the client builds the path without a probe.

Bots are client code in `apps/web/src/components/peeps/`. The server part, which decides who a bot is, is in
`apps/server/src/peeps/` ([below](#the-server-part)). The tray on Windows is in `apps/desktop/src/peeps/`
([below](#keep-running-when-the-window-closes-windows)).

## The bot folder (the files are the source of truth)

| file                                 | written by                                      | read by                                                                                                                 |
| ------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `bot.json`                           | the app (name, model, main thread id)           | the app; written last, so a half-made folder is not a bot                                                               |
| `SOUL.md`                            | create flow, the bot page's Settings, the owner | the bot, every task (first paragraph = what it is for)                                                                  |
| `AGENTS.md`                          | create flow                                     | Codex directly; Claude through `CLAUDE.md`                                                                              |
| `CLAUDE.md`                          | create flow (`@AGENTS.md @SOUL.md @MEMORY.md`)  | Claude, when a session starts                                                                                           |
| `MEMORY.md`, `memory/`               | the bot                                         | the bot (AGENTS.md tells it to re-read MEMORY.md at the start of each task, because a Claude session outlives one turn) |
| `.claude/skills/`, `.agents/skills/` | templates                                       | Claude / Codex                                                                                                          |

The app re-reads `bot.json` when a bot page opens, and keeps asking every 10 seconds while a folder in the bots
folder has none yet (another client may be creating that bot). Editing the files by hand is supported: a broken model falls back to
the machine's default. A `face` key from older versions is ignored and dropped on the next save.

## What reuses T3

- Creating: `projects.mutate` `project.create` (with `createWorkspaceRootIfMissing`), `projects.writeFile`,
  `orchestration.dispatchCommand` `thread.create`. Folder clashes are checked with `filesystem.getMetadata`, and a
  folder that already exists is never reused, so an old bot's memory is never overwritten.
- Removing: the bot page's Settings deletes its scheduled tasks and unregisters its project (`project.delete`,
  `force`), which drops its threads from the app. The folder stays on disk. A create that fails after the project exists
  unregisters it again, so no hidden half-made bot is left behind.
- Chat: the bot's main thread, shown with T3's own `ChatView` in embedded mode (the pattern workflow panes use). The
  bot has T3's `t3-code` MCP tools like any thread.
- Schedule: one upstream scheduled task per bot, `threadMode: "new_thread"`, `workspaceStrategy: root`, runtime mode
  `auto` (falls back to the most hands-off mode the provider supports, with a warning). Fixed times use the server's
  clock; the panel shows the zone from the `scheduledTasks.subscribe` stream.
- Reminders and the web address: T3's own scheduled tasks, made and cancelled through the same RPCs. A bot makes its
  own with T3's `schedule_task`. The server builds a task's id from the id of the command that made it
  (`scheduledTaskIdForCommand`), so `scheduled-task:peeps-reminder:<uuid>` and `scheduled-task:peeps-web:<project id>`
  say which screen a task came from, also after a bot edited it. There is one web address per bot.
- Plain words (`when/parseWhen.ts`) are read on the viewer's clock and zone; only shapes T3's scheduler has are taken.
  `once` is stored as an instant. Repeating times have no zone of their own in T3: they run on the machine's clock, and
  the page says what that is on the viewer's. A cron line is taken only when it is one time on some weekdays; T3's intervals count from when
  they are saved, so "0 * * * *" is refused.
- A reminder goes into the bot's main chat (`continue`), because a scheduled run's own thread is left out of the thread
  list and a reminder there would go unseen.
- A web call starts a thread of its own in `approval-required` ("Careful"), without the caller's text unless the owner
  turns that on, since T3's own tools are not asked about in any mode. The result of a call is the state of the thread it
  started, found by the first message id the server gives it (`scheduled-task-message:<task>:webhook:<delivery>`).
  Re-saving keeps a signature check set up in T3's settings.
- Runs that wait for the owner are named in a notice on top of the bot's page (`BotWaitingNotice`); T3 itself would leave
  them waiting without a word. A run that waits when the server stops is cancelled, not resumed; its call then says
  "Stopped".
- Mood: derived from the bot's threads with T3's `resolveSidebarThreadStatus` (pending approval or question = needs
  you, running turn = working, failed newest run = stuck, finished in the last 10 minutes = done) and the machine's
  connection (disconnected = offline).

## Names, not faces

The app says "T3 Code" like upstream; bots have no faces (removed 2026-12-04 at the owner's request). A bot is its
name: one line in the sidebar like a thread row, with a short word on the right only when there is news (needs you,
working, stuck, offline). The code, the folders and Peeps Dev keep the old name Peeps; see `peeps/brand/brand.ts` for
what an installed copy still depends on. The instructions written into each bot's `AGENTS.md` still say "a Peeps bot":
changing them would ask every existing bot to take new instructions.

## Instructions of older bots

`botInstructions.ts` holds every AGENTS.md text bots were made with. A changed text is a new entry at the end; the old ones
stay, because they are how an untouched section is told from one the owner wrote. The bot's Settings offers the update
only when one of Peeps' own sections is out of date, shows it first, and reads the file again before writing. A section
the owner changed, deleted or added stays. One limit: a bot with the first instructions and one whose owner deleted a
later section look the same, so the owner is offered that section again (never given it without a click).

## The server part

`apps/server/src/peeps/`. `upstream.ts` is the only file that imports upstream services. Nothing runs at startup, there is
no timer, and the database file is made the first time a bot's own chat uses a bot tool. A bot tool that can't check who
asks refuses.

**Is this the bot?** (`identity.ts`, on every call, from T3's rows and Peeps' own; `bot.json` is never asked). Only who a chat belongs to,
never what is written in it:

- The project: active, directly inside `<home>/bots`, and the owner's. Peeps wrote it down with this folder, or every command in
  the project's receipts (T3 keeps those for good, events for about a day) is one of the app's: a bare uuid, back to
  `project.create`. Anything else is "unconfirmed", another folder than the one written down is "moved". Without this an agent could
  point any project at a bot's folder. Nothing is said in the chat; the bot's Activity tab then has a line and a click under Advanced, which
  shows the folders and is refused when they changed meanwhile or another live project has that folder. Only that click and a
  successful tool call write a bot down: counting must not, or an agent could have itself confirmed.
- The chat: the owner started it, or a schedule of the bot's project did. `createdBy` alone is not enough; the command that made the
  thread must not be an agent's (`mcp:`, `command:mcp:`). Never a helper's, a linked machine's, a workflow's, or one T3 imported from
  its first version. An archived or deleted chat is none.

**Removed by the owner on 2026-12-02: judging what came into a chat.** Until then a message from another chat, agent or machine, a pull request
watch, an edited queue or answer, a merge, or an unconfirmed schedule turned bot tools off in that chat, with a notice and a click to
allow them again, and schedules were "trusted" one by one. The chat and the turn were both tried as the unit. The owner wants none of it: a bot's
own chats and scheduled runs always have the bot tools. Do not bring it back in another form. Limits for tools that act (bot messages) have to
work without switching tools off and without asking again and again: by permission level, the lowest mode of the chain, counts and
pauses, and a question about the one thing that is about to happen. So whatever is written into a bot's chat can have the
bot use its tools, and a tool that acts must be safe with that. `confirmed_schedule`, `confirmed_before` and `covered` in the database are
left as they were and not read (also not tidied); activity lines of that time stay in the file and are not listed.

Where a thread comes from is judged by what must not be there, so a test in `identity.integration.test.ts` pins the fields; a merge that adds one
needs a look. What it can't see: a provider's own helper agents and shells count as the bot, and a shell can do anything (PLAN 3.10).

**Offering the tools.** `McpServer.visibility` asks on every list and call; it only hides. Harnesses that search for tools
(`tool_search`) may find the name from any thread; calling it there still says there is no such tool. `bot_list` gives names,
the first paragraph of each `SOUL.md` as that bot's own words (no links followed, 200 characters) and whether a run is going.

**The database** is `<state>/peeps/peeps.sqlite`, its own file and connection (`SqlClient` always means upstream's). Migrations
only add, in one transaction. A file from a newer build, or one that is not ours, is opened read-only, left as it is and
reported; T3 starts as usual. What Peeps knows about a bot
goes after T3 marked its project deleted (at the next start, or with the next use after a day), not when it is archived; activity lines stay 90 days.

**Web calls.** `GET /api/peeps/*`, each with T3's own sign-in and `orchestration:read`; the owner's clicks are `POST`s with
`orchestration:operate`, JSON only. Agent, link and guest tokens are refused by T3's own check. The app sends them with upstream's
`executeConnectedEnvironmentHttpRequest`, which handles the cookie, a paired machine's token and relay sign-in; the group is
`projects` only to get the machine's address. An older server answers unknown addresses with the app's page and 200, so
only JSON with `peeps: 1` counts.

## Keep running when the window closes (Windows)

Not a service. The app stays, hidden, with the same bundled server, so there is one version and one home folder.

- `background.ts` is the hook and starts everything when it is loaded: in the packaged app on Windows, nowhere else. On
  macOS and Linux `keepRunning` is false and upstream's line decides, as before (`lifecycle.test.ts`).
- Peeps Dev is not packaged, so closing its window exits and its launcher sees it. `PEEPS_BACKGROUND_TEST=1` turns the tray
  on there for testing. It never writes a sign-in entry.
- The question on the first close is a T3 dialog in the page (`CloseQuestion`, in the sidebar's Bots section). The main process
  asks; the preload answers at once whether the page can show it. Without one (the welcome page) or without an answer in
  3 s (hung, not loaded) it is a native box instead, and the page can no longer show or answer it. Once the
  dialog shows, each press on X asks again, so a page that hangs later is noticed too. The choice is in `%APPDATA%\peeps\peeps-background.json`. Without a choice, and without a tray icon, nothing is
  ever hidden.
- Opening: a second start or the tray emits `activate` and asks for the main window by name, because `activate` opens
  nothing while the server is down. A sign-in's link back (`peeps://app/settings/...`) that comes while hidden is handed to
  upstream again once the window shows; `brand.ts` swaps the scheme T3 accepts there, nothing else.
- A server that crashes is started again by upstream, which then opens its window. While hidden, that window is destroyed
  before it shows unless the owner asked (tray, second start); the tray says what happened instead. Only one window per
  stop or restart, so the rare window that a shortcut or `peeps <folder>` asks for in those seconds may be the one taken
  away, and the next one stays. It sees a crash by the process in `<state>/server-runtime.json`, so servers in WSL are not watched.
- Upstream installs nothing by itself, so after 3 days hidden with a newer build known the tray says "Open T3 Code to update".
- The sign-in entry is `io.github.averwastaken.peeps` under HKCU Run, written and read through Electron, so switching it off
  in Task Manager counts. The uninstaller clears it, updates don't (a macro `brand.ts` adds to `installer.nsh`).
- Settings > General shows the rows of `PeepsSettings`, the one place for Peeps settings (later slices add rows there, not
  another upstream line). Upstream's preload is untouched: a second sandboxed preload, written before each window loads to
  `%APPDATA%\peeps\peeps\settings-bridge.js`, gives the app's own top-level page five calls: on/off values, one listener, and one of three fixed answers.
  The main process refuses any sender that is not the app's own window, top frame and origin, and any window a page opened.
  The file is in the user's own profile and Electron reads it on every page load: whoever can change it can change the
  per-user install too. Move it into the app package before turning on asar integrity.

What it leans on upstream: `DesktopWindow.revealOrCreateMain`, `DesktopState.primaryBackendStartup` and `quitting`, the
`server-runtime.json` file, the app's own-origin window, and that the main window is shown from `ready-to-show`.

## Hooks in upstream files (merge risk)

The lines are listed with their reason and November churn in `peeps/scripts/check-hooks.ts`, which fails the daily
merge gate and the PR check if one is missing. They do seven things:

- **Section and lists.** `Sidebar.tsx` and `useSidebarProjectGroups.ts` render the Bots section, keep bot folders out of
  the project list, and keep a bot's own chat and its scheduled runs out of the thread list. Only those are hidden: the
  main chat by `mainThreadId`, a run by the schedule named in its first run record (the server's own link, read once per
  thread; its title stands in until then). Threads the owner or a bot starts in a bot's folder are always listed, and
  so is anything that cannot be placed.
- **New threads.** A bot's folder is never the default or an offered project: the default project, the last used
  project, the start page, the palette and draft pickers, the keyboard shortcuts, deep links, the handoff chooser, and
  "new thread" from inside a bot's chat all go through `bots/botProjects.ts`. With only bots, T3 shows its usual
  "no projects" path. `useProjects()` itself is not filtered, because about 60 places look a project up by id.
- **Messages between threads.** `messages/`: a tool row that sends to a thread says "Sending a message to <name>" (sent,
  failed, declined, stopped), with the bot's name, else the thread's title, else T3's own words when neither is known. It
  rides on T3's lookup for "Read thread" rows, so it costs the same. Above a message another thread sent, "<thread> sent
  a message" shows in a bot's chat, and in any chat when a bot sent it. A bot's own side threads keep their titles inside
  that bot's chats. Left as T3 has them: the group summary ("Sent 1 message"), the queued message above the composer,
  and the screen reader's activity announcement.

- **Window lifecycle.** `DesktopLifecycle.ts`: one import, one line before upstream's own rule for the last window.
- **Settings.** `SettingsPanels.tsx`: one import, `<PeepsSettings />` at the top of General.
- **Server.** `server.ts`: one import, the routes, and the runtime for the tools (in the short pipe of `McpHttpServer.layer`,
  since the pipe of the routes is one short of the 20 the types allow). `McpHttpServer.ts`: one import, and the tools as the
  first entry of `layerTools` (as the last one it conflicted on 3 and 12 Nov). Without the runtime the entry adds nothing,
  so upstream's context budget test measures only upstream's tools.

- **AI Elements.** `vite.config.ts`: one import, one plugin. The plugin (`components/ai-elements/swap.vite.ts`) makes the
  app load our versions of a few upstream chat files instead of the originals, in dev and in builds, never in tests, so
  upstream's tests keep testing upstream's components and no chat file is edited. Each version in `ai-elements/t3/`
  re-exports the original and takes its props from it: a prop upstream adds is ignored, a renamed or deleted file just
  ends that swap (T3's own part shows again, with a warning in the build). Swapped: the work log (React Bits ThoughtLine
  for "Working for", "Thinking…" and a group's summary, its steps for the calls inside), the model's reasoning (its own
  ThoughtLine with the text under it, never a step: `TimelineWorkEntryRow`), the work log rows (Trace), approvals
  (Confirmation), system dividers (Marker), code fences (Code Block) and the copy button. The shadcn parts sit in
  `ai-elements/ui/`, not `components/ui/`, so an upstream file of the same name can't clash. The "Worked for" fold is a
  local function of `MessagesTimeline.tsx`, so it has a hook instead: one import and one early return in
  `TurnFoldTimelineRow` that hands upstream's loading state to `ai-elements/TurnFoldLine.tsx` (null in tests, so tests
  still see upstream's fold). A running turn has one live line: `usePeepsRows` (one import and one wrapped line in
  `MessagesTimeline.tsx`, after `useStableRows`) folds the live row right under "Working for" (upstream's "Thinking", the
  streaming thought, or the running calls as "Reading 3 files…") into that row, so the line crossfades instead of
  stacking. It works on the stable rows because their cache compares only upstream's fields. The same hook gives rows
  their motion with `PeepsRowMotion` in `renderItem`: rows new while the chat is open grow in, and when a turn ends the
  rows upstream drops into the "Worked for" fold stay about 400ms to fold shut where they stood. Background work the thread waits on is a turning
  clock (`ThreadActivityBanners`). The glyph is a brain, not React Bits' sparkle (owner, 4 Dec), so T3's
  `t3code/no-sparkles-icon` applies to our files too. The user's bubble and the composer stay T3's.

Replayed day by day over November (2 Nov to 2 Dec 2026) with every hook placed: 2 of 30 days conflict (11 and 12 Nov, `Sidebar.tsx`). The `CommandPalette.tsx` import on 19 days and the `mainAppLocation.ts` line on
6 could not be placed on the older text, so those are not covered.
Replayed again with the message, tray and settings lines (40 hooks): 2 of 30 days, 11 and 13 Nov, both `Sidebar.tsx`. The
tray and settings lines add none. With the five server lines (45 hooks) it is still 2 of 30, both
`Sidebar.tsx`. `TimelineWorkEntryRow.tsx` is not really measured: T3's code its lines sit in is from
about 29 Nov, so measure it again on 2027-01-02.

`apps/web/src/routeTree.gen.ts` also changes (two new routes). It is generated; the daily merge regenerates it on a
conflict.

New English strings use `msg()`/`gt()` like upstream, but the translation catalogs are not regenerated: other
languages show English for bot screens, and the catalogs (changed upstream on about half the days) stay untouched.

If a hook goes missing after a merge: put the line back at the spot in the table, run
`node peeps/scripts/check-hooks.ts`, then the web typecheck.
