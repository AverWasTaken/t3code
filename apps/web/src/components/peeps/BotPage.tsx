import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { ArrowLeftIcon, PanelRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { ComposerHandleContext } from "~/composerHandleContext";
import { isElectron } from "~/env";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";
import { environmentPresentations } from "~/state/presentation";
import { useEnvironmentShellStatus } from "~/state/shell";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useNowMinute } from "~/hooks/useNowMinute";
import { buildThreadRouteParams } from "~/threadRoutes";
import ChatView from "~/components/ChatView";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SidebarInset } from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";

import { BotActivityPanel } from "./activity/BotActivityPanel";
import { BotToolsNotice } from "./activity/BotToolsNotice";
import { BotFace } from "./faces/BotFace";
import type { FaceMood } from "./faces/faceSpec";
import { BOT_MOOD_WORD } from "./bots/botCopy";
import { botChatPane, botConnection } from "./bots/botChatPane";
import { resolveBotMood } from "./bots/botMood";
import { BotSchedulePanel } from "./bots/BotSchedulePanel";
import { BotSettingsPanel } from "./bots/BotSettingsPanel";
import { BotWaitingNotice } from "./bots/BotWaitingNotice";
import { refreshBotFile, useBot, useBotMood, useBotThreads, type PeepsBot } from "./bots/botState";
import { startBotChat } from "./bots/createBot";
import { useBotPause } from "./permissions/botPause";
import { BotPausedNotice } from "./permissions/BotPausedNotice";
import { PERMISSION_COPY } from "./permissions/permissionCopy";

const BOT_PAGE_COPY = {
  missing: msg("This bot is no longer on this machine, or its machine is offline."),
  allBots: msg("All bots"),
  panel: msg("Schedule, runs, activity, and settings"),
  tabs: {
    schedule: msg("Schedule"),
    runs: msg({ context: "tab: the bot's past threads" })`Runs`,
    activity: msg("Activity"),
    settings: msg("Settings"),
  },
  noChat: msg("This bot has no chat yet."),
  startChat: msg("Start a chat"),
  offlineTitle: (machine: string) => msg`${{ machine }} is offline`,
  offlineTitleUnnamed: msg("This bot's machine is offline"),
  offline: msg("Your chat is safe on that machine. It will open again once it's back online."),
  unreadableTitle: msg("This bot's file can't be read"),
  unreadable: (path: string) => msg`Check bot.json in ${{ path }}, then try again.`,
  tryAgain: msg("Try again"),
  loadingChat: msg("Loading chat…"),
  backToChat: msg("Back to chat"),
  openFull: msg("Open full thread"),
  noRuns: msg("No runs yet. Scheduled runs and threads this bot starts will appear here."),
  mainChat: msg({ context: "the bot's own chat thread" })`Main chat`,
} as const;

type Tab = keyof typeof BOT_PAGE_COPY.tabs;

// Sidebar, chat, and panel need about this much to sit side by side.
const NARROW_QUERY = "(max-width: 1023px)";

export function BotPage({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const m = useMessages();
  const bot = useBot(environmentId, projectId);
  if (bot === null) {
    return (
      <SidebarInset className="h-dvh min-h-0">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <Link to="/bots" className="text-sm text-muted-foreground hover:text-foreground">
            {m(BOT_PAGE_COPY.allBots)}
          </Link>
        </WorkspacePageHeader>
        <p className="p-6 text-sm text-muted-foreground">{m(BOT_PAGE_COPY.missing)}</p>
      </SidebarInset>
    );
  }
  return <BotPageContent key={bot.key} bot={bot} />;
}

function BotPageContent({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const { mood } = useBotMood(bot);
  const paused = useBotPause(bot) !== null && mood !== "needsYou";
  const identities = useEnvironmentIdentities();
  const machineLabel =
    identities.find((entry) => entry.environmentId === bot.environmentId)?.label ?? "";
  // Where the panel covers the chat, a bot should still open on its chat.
  const [panelOpen, setPanelOpen] = useState(() => !window.matchMedia(NARROW_QUERY).matches);
  const [tab, setTab] = useState<Tab>("schedule");
  const [openThreadId, setOpenThreadId] = useState<ThreadId | null>(null);
  const mainThreadId = (bot.file.mainThreadId as ThreadId | null) ?? null;
  const shownThreadId = openThreadId ?? mainThreadId;

  const openThread = (threadId: ThreadId) => {
    setOpenThreadId(threadId);
    if (window.matchMedia(NARROW_QUERY).matches) setPanelOpen(false);
  };

  // The bot's files are the source of truth and may have been edited outside the app.
  const { environmentId, workspaceRoot } = bot;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads bot.json from disk when the page opens
  useEffect(() => {
    refreshBotFile({ environmentId, workspaceRoot });
  }, [environmentId, workspaceRoot]);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <BotFace spec={bot.file.face} size={28} mood={mood} className="shrink-0" />
          {/* One line, like T3's chat header: the desktop title bar has no room for two. */}
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <h1 className="min-w-0 truncate text-sm font-medium">{bot.file.name}</h1>
            <p className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
              <span className={moodTextClass(paused ? "needsYou" : mood)}>
                {m(paused ? PERMISSION_COPY.paused : BOT_MOOD_WORD[mood])}
              </span>
              {machineLabel ? (
                <span className="hidden sm:inline">{` · ${machineLabel}`}</span>
              ) : null}
            </p>
          </div>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          // Lines up with the panel buttons of T3's chat header; the desktop app insets its own.
          className={cn(!isElectron && "sm:-me-2")}
          aria-label={m(BOT_PAGE_COPY.panel)}
          aria-pressed={panelOpen}
          title={m(BOT_PAGE_COPY.panel)}
          onClick={() => setPanelOpen(!panelOpen)}
        >
          <PanelRightIcon />
        </Button>
      </WorkspacePageHeader>
      <div className="max-h-[40dvh] shrink-0 space-y-2 overflow-y-auto border-b p-2 empty:hidden">
        <BotWaitingNotice
          bot={bot}
          // On a narrow screen the panel covers the chat, so its question is not on screen either.
          shownThreadId={
            panelOpen && window.matchMedia(NARROW_QUERY).matches ? null : shownThreadId
          }
          onOpen={openThread}
        />
        <BotPausedNotice bot={bot} />
        <BotToolsNotice
          bot={bot}
          threadId={shownThreadId}
          onNewChat={() => setOpenThreadId(null)}
        />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={cn("min-h-0 min-w-0 flex-1 flex-col", panelOpen ? "hidden lg:flex" : "flex")}
        >
          {openThreadId !== null && openThreadId !== mainThreadId ? (
            <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3">
              <Button size="xs" variant="ghost" onClick={() => setOpenThreadId(null)}>
                <ArrowLeftIcon />
                {m(BOT_PAGE_COPY.backToChat)}
              </Button>
            </div>
          ) : null}
          <BotChat
            key={shownThreadId}
            bot={bot}
            machineLabel={machineLabel}
            threadRef={
              shownThreadId === null ? null : scopeThreadRef(bot.environmentId, shownThreadId)
            }
            isMain={shownThreadId === mainThreadId}
          />
        </div>
        {panelOpen ? (
          <aside className="flex min-h-0 w-full shrink-0 flex-col border-s bg-background lg:w-[24rem]">
            <div className="shrink-0 border-b px-4 py-3">
              <ToggleGroup
                className="w-full *:flex-1"
                value={[tab]}
                onValueChange={(value) => {
                  const next = value[0] as Tab | undefined;
                  if (next) setTab(next);
                }}
              >
                {(Object.keys(BOT_PAGE_COPY.tabs) as Tab[]).map((key) => (
                  <Toggle key={key} value={key}>
                    {m(BOT_PAGE_COPY.tabs[key])}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {tab === "schedule" ? (
                <BotSchedulePanel bot={bot} machineLabel={machineLabel} onOpenThread={openThread} />
              ) : tab === "runs" ? (
                <BotRuns
                  bot={bot}
                  mainThreadId={mainThreadId}
                  shownThreadId={shownThreadId}
                  onOpen={openThread}
                />
              ) : tab === "activity" ? (
                <BotActivityPanel
                  bot={bot}
                  onOpenThread={openThread}
                  onNewChat={() => setOpenThreadId(null)}
                />
              ) : (
                // Starts over once the file is read, so a remembered one is never saved over it.
                <BotSettingsPanel key={`${bot.file.id}:${bot.loaded}`} bot={bot} />
              )}
            </div>
          </aside>
        ) : null}
      </div>
    </SidebarInset>
  );
}

function BotChat({
  bot,
  machineLabel,
  threadRef,
  isMain,
}: {
  readonly bot: PeepsBot;
  readonly machineLabel: string;
  readonly threadRef: ScopedThreadRef | null;
  readonly isMain: boolean;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const shell = useQuietThreadShell(threadRef);
  const threadListLive = useEnvironmentShellStatus(bot.environmentId) === "live";
  const phase = useAtomValue(
    environmentPresentations.presentationAtom(bot.environmentId),
    (environment) => environment?.connection.phase ?? null,
  );
  const pane = botChatPane({
    connection: botConnection(phase),
    botFile: bot.broken ? "unreadable" : bot.loaded ? "read" : "reading",
    threadId: threadRef?.threadId ?? null,
    isMain,
    threadKnown: shell !== null,
    threadListLive,
  });
  if (threadRef === null || pane !== "chat") {
    return pane === "start" ? (
      <StartChat bot={bot} />
    ) : pane === "offline" ? (
      <Empty size="compact">
        <EmptyMedia>
          <BotFace spec={bot.file.face} size={96} mood="offline" />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>
            {m(
              machineLabel
                ? BOT_PAGE_COPY.offlineTitle(machineLabel)
                : BOT_PAGE_COPY.offlineTitleUnnamed,
            )}
          </EmptyTitle>
          <EmptyDescription>{m(BOT_PAGE_COPY.offline)}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    ) : pane === "unreadable" ? (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>{m(BOT_PAGE_COPY.unreadableTitle)}</EmptyTitle>
          <EmptyDescription className="wrap-anywhere">
            {m(BOT_PAGE_COPY.unreadable(bot.workspaceRoot))}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => refreshBotFile(bot)}>
            {m(BOT_PAGE_COPY.tryAgain)}
          </Button>
        </EmptyContent>
      </Empty>
    ) : (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        {m(BOT_PAGE_COPY.loadingChat)}
      </p>
    );
  }
  const openFull = () =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  // The diff panel and the terminal belong to the full thread view, so both lead there.
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: openFull,
    runShellCommand: openFull,
  };
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={panel}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}

/** A bot whose main chat is missing (deleted, or never made) gets a fresh one. */
function StartChat({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    await startBotChat(bot).catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : String(cause)),
    );
    setBusy(false);
  };
  return (
    <Empty size="compact">
      <EmptyMedia>
        <BotFace spec={bot.file.face} size={96} />
      </EmptyMedia>
      <EmptyDescription>{m(BOT_PAGE_COPY.noChat)}</EmptyDescription>
      <EmptyContent>
        <Button disabled={busy} onClick={() => void start()}>
          {m(BOT_PAGE_COPY.startChat)}
        </Button>
        {error === null ? null : (
          <p role="alert" className="text-xs text-destructive-foreground">
            {error}
          </p>
        )}
      </EmptyContent>
    </Empty>
  );
}

function BotRuns({
  bot,
  mainThreadId,
  shownThreadId,
  onOpen,
}: {
  readonly bot: PeepsBot;
  readonly mainThreadId: ThreadId | null;
  readonly shownThreadId: ThreadId | null;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const threads = useBotThreads(bot);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  if (threads.length === 0) {
    return <p className="text-xs text-muted-foreground">{m(BOT_PAGE_COPY.noRuns)}</p>;
  }
  return (
    <ul className="-mx-2.5 space-y-0.5">
      {threads.map((thread) => {
        const { mood } = resolveBotMood({ connected: true, threads: [thread], nowMs });
        const active = thread.id === shownThreadId;
        return (
          <li key={thread.id}>
            <button
              type="button"
              onClick={() => onOpen(thread.id)}
              aria-current={active ? "true" : undefined}
              className={cn(
                "flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                active && "bg-accent",
              )}
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">
                  {thread.id === mainThreadId ? m(BOT_PAGE_COPY.mainChat) : thread.title}
                </span>
                <time
                  dateTime={thread.updatedAt}
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                >
                  {formatRelativeTimeLabel(thread.updatedAt, nowMs, m)}
                </time>
              </span>
              {mood === "idle" ? null : (
                <span
                  className={cn(
                    "text-xs",
                    moodTextClass(mood) ??
                      (mood === "done" ? "text-success-foreground" : "text-muted-foreground"),
                  )}
                >
                  {m(BOT_MOOD_WORD[mood])}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Needs-you and stuck lines use the same amber and red as the sidebar row. */
function moodTextClass(mood: FaceMood): string | undefined {
  if (mood === "needsYou") return "text-warning-foreground";
  if (mood === "stuck") return "text-destructive-foreground";
  return undefined;
}
