#!/usr/bin/env node
// Fails when one of the Peeps one-line hooks in upstream files has gone missing (a merge can drop
// one silently: the app still builds, but bots vanish from the sidebar). Run by the merge gate and
// the PR check. Usage: node peeps/scripts/check-hooks.ts [--root <dir>]. Churn below is Nov 2026.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export type Hook = {
  readonly file: string;
  readonly line: string;
  readonly why: string;
};

export const HOOKS: readonly Hook[] = [
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: 'import { PeepsBotsSection, usePeepsVisibleThreadShells } from "./peeps/PeepsBotsSection";',
    why: "imports the Bots section and the thread filter (import lines changed on 1 day in Nov)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "<PeepsBotsSection />",
    why: "renders the Bots section between SidebarChromeHeader and SidebarContent (2 days in Nov)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "const threads = usePeepsVisibleThreadShells(useQuietThreadShells());",
    why: "keeps bot threads out of the normal thread list (0 days in Nov)",
  },
  {
    file: "apps/web/src/hooks/useSidebarProjectGroups.ts",
    line: 'import { usePeepsVisibleProjects } from "../components/peeps/PeepsBotsSection";',
    why: "imports the project filter (file changed on 1 day in Nov)",
  },
  {
    file: "apps/web/src/hooks/useSidebarProjectGroups.ts",
    line: "const projects = usePeepsVisibleProjects(useProjects());",
    why: "keeps bot folders out of the normal project list (0 days in Nov)",
  },
  {
    file: "apps/web/src/components/sidebar/mainAppLocation.ts",
    line: 'pathname === "/bots" ||',
    why: "makes /bots a sidebar utility page, like /workflows (6 days in Nov for the function)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: 'import { usePeepsBotFolders } from "./peeps/usePeepsBotFolders";',
    why: "folder sidebar: gives visible threads in a bot folder a folder (file 26 of 30 days)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "const botFolders = usePeepsBotFolders();",
    why: "the folders for it (0 days)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "...projectGroups.filter((project) => project.archived), ...botFolders]",
    why: "adds them after the normal folders (0 days)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "newThreadDisabled={newThreadDisabled}",
    why: "the New thread button always does something (0 days)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "{projectGroups.length === 0 ? (",
    why: 'bots only shows "No projects yet" (0 days)',
  },
  {
    file: "apps/web/src/hooks/useHandleNewThread.ts",
    line: "const projects = usePeepsVisibleProjects(useProjects());",
    why: "the default project is never a bot (file 6 days, line 0)",
  },
  {
    file: "apps/web/src/shortcuts/chatRouteCommands.ts",
    line: "readPeepsVisibleProjects(readProjects())",
    why: "keyboard new thread (file 9 days, line 0)",
  },
  {
    file: "apps/web/src/lib/chatThreadActions.ts",
    line: "if (context.activeThread && !isPeepsBotProject(context.activeThread)) {",
    why: "new thread from a bot chat leaves the bot folder (file 1 day, line 0)",
  },
  {
    file: "apps/web/src/lib/chatThreadActions.ts",
    line: "if (context.activeDraftThread && !isPeepsBotProject(context.activeDraftThread)) {",
    why: "same for a draft (line 0)",
  },
  {
    file: "apps/web/src/components/CommandPaletteLookups.ts",
    line: "const projects = usePeepsVisibleProjects(useProjects());",
    why: "palette and draft pickers (file 2 days, line 0)",
  },
  {
    file: "apps/web/src/components/CommandPalette.tsx",
    line: "if (projects.some((project) => !isPeepsBotProject({ ...project, projectId: project.id }))) {",
    why: "palette new thread action (file 23 days, line 0)",
  },
  {
    file: "apps/web/src/routes/_chat.index.tsx",
    line: "const projects = usePeepsVisibleProjects(useProjects());",
    why: "start page (file 2 days, line 0)",
  },
  {
    file: "apps/web/src/components/promptLinks/NewThreadLinkView.tsx",
    line: "visibleProjects.filter((project) => project.isScratch !== true),",
    why: "deep link fallback (file 4 days, line 0)",
  },
  {
    file: "apps/web/src/components/desktop/SnapShotCoordinator.tsx",
    line: "!isPeepsBotProjectKey(projectKey)",
    why: "a bot is never the last used project (file 5 days, line 1)",
  },
  {
    file: "apps/web/src/components/chat/useHandoffProject.tsx",
    line: "const projects = usePeepsVisibleProjects(useProjects());",
    why: "handoff chooser (file 1 day, line 0)",
  },
  {
    file: "apps/web/src/shortcuts/chatRouteCommands.ts",
    line: "projects: readPeepsVisibleProjects(readProjects()),",
    why: "keyboard new thread counts non-bot projects (line 0)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: ": shell && !isPeepsBotProject(shell)",
    why: "settling the last thread of a bot folder goes to the start page",
  },
  {
    file: "apps/web/src/hooks/useThreadActions.ts",
    line: "isPeepsBotProject(thread)",
    why: "archiving the last thread of a bot folder goes to the start page",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "if (!started && !startWithoutProject(router))",
    why: "New thread with no project goes to the start page",
  },
  {
    file: "apps/web/src/shortcuts/chatRouteCommands.ts",
    line: "if (!started && !startWithoutProject(router))",
    why: "same for the shortcut",
  },
  {
    file: "apps/web/src/components/CommandPalette.tsx",
    line: "peepsProjectTitle(currentProject);",
    why: "the palette never offers a new thread in a bot (line 0)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "const newThreadDisabled = usePeepsNewThreadDisabled(projectGroups.length);",
    why: "New thread waits for projects to load, nothing else disables it",
  },
  {
    file: "apps/desktop/src/app/DesktopLifecycle.ts",
    line: 'import * as PeepsBackground from "../peeps/background.ts";',
    why: "loads the tray (file 3 days, import lines 0)",
  },
  {
    file: "apps/desktop/src/app/DesktopLifecycle.ts",
    line: "if (yield* PeepsBackground.keepRunning) return;",
    why: "keeps Peeps on when the last window closes (line 0)",
  },
  {
    file: "apps/web/src/components/settings/SettingsPanels.tsx",
    line: 'import { PeepsSettings } from "../peeps/settings/PeepsSettings";',
    why: "Peeps' part of Settings > General (file 14 days, import lines 0)",
  },
  {
    file: "apps/web/src/components/settings/SettingsPanels.tsx",
    line: "<PeepsSettings />",
    why: "renders it above Notifications (line 0)",
  },
  {
    file: "apps/web/src/components/chat/TimelineWorkEntryRow.tsx",
    line: 'import * as peeps from "../peeps/messages/threadSend";',
    why: 'imports the names for "send to a thread" rows (file 12 days in Nov)',
  },
  {
    file: "apps/web/src/components/chat/TimelineWorkEntryRow.tsx",
    line: "peeps.threadSendTarget(entry.structuredPayload, sourceEnvironmentId);",
    why: "send rows look up their thread like T3 read rows do",
  },
  {
    file: "apps/web/src/components/chat/TimelineWorkEntryRow.tsx",
    line: "const shell = peeps.useBotNamedThread(namedShell, ref, entry, sourceEnvironmentId);",
    why: "a bot goes by its name in tool rows",
  },
  {
    file: "apps/web/src/components/chat/TimelineWorkEntryRow.tsx",
    line: "if (peeps.isThreadSend(entry)) return peeps.threadSendLabel(target, status, resolve);",
    why: '"Sending a message to <name>" instead of "Sending to a T3 thread"',
  },
  {
    file: "apps/web/src/components/chat/TimelineWorkEntryRow.tsx",
    line: 'if ("sends" in label) return <peeps.ThreadSendLabel {...{ label, linked, title }} />;',
    why: "the same, with the name linked",
  },
  {
    file: "apps/web/src/components/chat/TimelineUserMessageRow.tsx",
    line: 'import { BotSenderLine, useBotSender } from "../peeps/messages/BotSenderLine";',
    why: "imports the sender line (file 14 days in Nov)",
  },
  {
    file: "apps/web/src/components/chat/TimelineUserMessageRow.tsx",
    line: "const from = useBotSender(folded ? senderRef : null, ctx.threadRef, senderTitle, canOpenSender);",
    why: "who sent a message into a bot chat",
  },
  {
    file: "apps/web/src/components/chat/TimelineUserMessageRow.tsx",
    line: "<BotSenderLine from={from} />",
    why: '"<thread> sent a message" above the message',
  },
  {
    file: "apps/web/vite.config.ts",
    line: 'import { aiElementsSwapPlugin } from "./src/components/ai-elements/swap.vite";',
    why: "imports the AI Elements swap (file 16 of 30 days, these lines 0)",
  },
  {
    file: "apps/web/vite.config.ts",
    line: "      aiElementsSwapPlugin(),",
    why: "loads the AI Elements versions of chat parts in dev and builds, not tests (next line 1 day)",
  },
  {
    file: "apps/web/src/components/chat/MessagesTimeline.tsx",
    line: 'import { PeepsTurnFold } from "../ai-elements/TurnFoldLine";',
    why: "imports the ThoughtLine fold (after the last import; file 22 of 30 days)",
  },
  {
    file: "apps/web/src/components/chat/MessagesTimeline.tsx",
    line: "  if (PeepsTurnFold) return <PeepsTurnFold row={row} fold={{ loading, error, toggle }} />;",
    why: 'draws "Worked for" as a ThoughtLine; first line after useDeferredWorkLoading in TurnFoldTimelineRow',
  },
  {
    file: "apps/web/src/components/chat/MessagesTimeline.tsx",
    line: 'import { PeepsRowMotion, usePeepsRows } from "../ai-elements/RowMotion";',
    why: "imports the live line fold and the row motion (after the TurnFoldLine import)",
  },
  {
    file: "apps/web/src/components/chat/MessagesTimeline.tsx",
    line: "  const rows = usePeepsRows(useStableRows(rawRows, listIdentityKey), listIdentityKey);",
    why: 'folds the live row into the "Working for" line and keeps folding rows a moment (line 0 days in Nov)',
  },
  {
    file: "apps/web/src/components/chat/MessagesTimeline.tsx",
    line: "            <PeepsRowMotion row={item} content={TimelineRowContent} />",
    why: "rows grow in and fold shut in place; in renderItem, in place of <TimelineRowContent row={item} />",
  },
  {
    file: "apps/server/src/server.ts",
    line: 'import * as Peeps from "./peeps/Peeps.ts";',
    why: "imports the Peeps server part (import lines 0 days in Nov)",
  },
  {
    file: "apps/server/src/server.ts",
    line: "    Peeps.layer,",
    why: "adds /api/peeps to the routes (0 days)",
  },
  {
    file: "apps/server/src/server.ts",
    // Both lines: in another pipe the tools would be gone without a word.
    line: "    Layer.provide(ProjectionStoreV2.layer),\n    Layer.provide(Peeps.runtime),",
    why: "gives the bot tools their runtime; without it there are none, and nothing says so",
  },
  {
    file: "apps/server/src/mcp/McpHttpServer.ts",
    line: 'import * as Peeps from "../peeps/Peeps.ts";',
    why: "imports the bot tools",
  },
  {
    file: "apps/server/src/mcp/McpHttpServer.ts",
    line: "  Peeps.mcpTools(toolkitRegistration),",
    why: "adds the bot tools to layerTools",
  },
];

export function missingHooks(root: string): Hook[] {
  return HOOKS.filter((hook) => {
    const file = NodePath.join(root, hook.file);
    if (!NodeFS.existsSync(file)) return true;
    const found = NodeFS.readFileSync(file, "utf8").split(hook.line).length - 1;
    // One hook's text can sit inside another's, so each of them needs its own place in the file.
    const wanted = HOOKS.filter((o) => o.file === hook.file && o.line.includes(hook.line)).length;
    return found < wanted;
  });
}

const isMain =
  process.argv[1] !== undefined &&
  NodePath.resolve(process.argv[1]) === NodeURL.fileURLToPath(import.meta.url);
if (isMain) {
  const rootFlag = process.argv.indexOf("--root");
  const root =
    rootFlag >= 0 && process.argv[rootFlag + 1]
      ? NodePath.resolve(process.argv[rootFlag + 1]!)
      : NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..", "..");
  const missing = missingHooks(root);
  if (missing.length === 0) {
    console.log(`peeps hooks: all ${HOOKS.length} present`);
  } else {
    console.error(`peeps hooks: ${missing.length} of ${HOOKS.length} missing`);
    for (const hook of missing) console.error(`  ${hook.file}: ${hook.line}\n    (${hook.why})`);
    console.error("Put each line back where peeps/docs/bots.md says, then rerun this check.");
    process.exitCode = 1;
  }
}
