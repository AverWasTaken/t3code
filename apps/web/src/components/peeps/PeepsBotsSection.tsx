import { Link, useRouterState } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironmentIdentities } from "~/state/environments";
import { SidebarHeaderIconButton } from "~/components/sidebar/SidebarThreadHeader";

import { BotFace } from "./faces/BotFace";
import { BOT_OFFLINE, BOT_READY, BOTS_SECTION_COPY, botStatusLine } from "./bots/botCopy";
import { useBotMood, useBots, type PeepsBot } from "./bots/botState";
import { CreateBotDialogHost, openCreateBot } from "./bots/CreateBotDialog";
import { useBotPause } from "./permissions/botPause";
import { PERMISSION_COPY } from "./permissions/permissionCopy";
import { CloseQuestion } from "./settings/CloseQuestion";

export { usePeepsVisibleProjects } from "./bots/botProjects";
export { usePeepsVisibleThreadShells } from "./bots/botState";

/** Bots listed before the rest fold under "Show all". */
const FOLDED_COUNT = 6;

/**
 * The Bots section at the top of the sidebar, above projects and threads. Rendered by the one
 * Peeps line in `Sidebar.tsx`; everything else about bots lives in this folder.
 */
export function PeepsBotsSection() {
  const m = useMessages();
  const bots = useBots();
  const [expanded, setExpanded] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const identities = useEnvironmentIdentities();
  const machineLabels = new Map(identities.map((entry) => [entry.environmentId, entry.label]));
  const showMachine = new Set(bots.map((bot) => bot.environmentId)).size > 1;
  const sorted = bots.toSorted((a, b) => a.file.name.localeCompare(b.file.name));
  const shown = expanded ? sorted : sorted.slice(0, FOLDED_COUNT);

  return (
    // Above the header's artwork, which fades out over the first rows, like T3's own groups.
    <section
      aria-label={m(BOTS_SECTION_COPY.heading)}
      className="relative z-[1] flex shrink-0 flex-col gap-0.5 p-(--sidebar-content-inset) pb-0 [--bot-face-ring:var(--sidebar)]"
    >
      <div className="flex h-8 items-center gap-1 ps-(--sidebar-row-content-inset)">
        <Link
          to="/bots"
          className="min-w-0 flex-1 truncate rounded-sm text-xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={m(BOTS_SECTION_COPY.openAll)}
        >
          {m(BOTS_SECTION_COPY.heading)}
        </Link>
        <SidebarHeaderIconButton
          label={m(BOTS_SECTION_COPY.newBot)}
          onClick={() => openCreateBot()}
        >
          <PlusIcon />
        </SidebarHeaderIconButton>
      </div>
      {bots.length === 0 ? (
        <button
          type="button"
          onClick={() => openCreateBot()}
          className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-(--sidebar-row-content-inset) text-left text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          <PlusIcon className="size-4" />
          {m(BOTS_SECTION_COPY.firstBot)}
        </button>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {shown.map((bot) => (
            <BotRow
              key={bot.key}
              bot={bot}
              active={pathname === `/bots/${bot.environmentId}/${bot.projectId}`}
              machineLabel={showMachine ? (machineLabels.get(bot.environmentId) ?? null) : null}
            />
          ))}
        </ul>
      )}
      {sorted.length > FOLDED_COUNT ? (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="h-7 cursor-pointer rounded-md px-(--sidebar-row-content-inset) text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          {expanded ? m(BOTS_SECTION_COPY.showFewer) : m(BOTS_SECTION_COPY.showAll(sorted.length))}
        </button>
      ) : null}
      <div
        role="separator"
        className="mx-(--sidebar-row-content-inset) mt-2 h-px bg-sidebar-border"
      />
      <CreateBotDialogHost />
      <CloseQuestion />
    </section>
  );
}

function BotRow({
  bot,
  active,
  machineLabel,
}: {
  readonly bot: PeepsBot;
  readonly active: boolean;
  readonly machineLabel: string | null;
}) {
  const m = useMessages();
  const { mood, thread } = useBotMood(bot);
  const paused = useBotPause(bot) !== null;
  const line = m(
    paused && mood !== "needsYou"
      ? PERMISSION_COPY.paused
      : (botStatusLine(mood, thread, bot.file.mainThreadId) ??
          (mood === "offline"
            ? BOT_OFFLINE
            : machineLabel !== null
              ? BOTS_SECTION_COPY.onMachine(machineLabel)
              : BOT_READY)),
  );
  return (
    <li>
      <Link
        to="/bots/$environmentId/$projectId"
        params={{ environmentId: bot.environmentId, projectId: bot.projectId }}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-11 w-full select-none items-center gap-2.5 rounded-md px-(--sidebar-row-content-inset) text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active
            ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
            : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
          mood === "offline" && "opacity-70",
        )}
      >
        <BotFace spec={bot.file.face} size={34} mood={mood} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm leading-5">{bot.file.name}</span>
          <span
            className={cn(
              "truncate text-xs leading-4",
              mood === "needsYou" || paused
                ? "text-warning-foreground"
                : mood === "stuck"
                  ? "text-destructive-foreground"
                  : "text-sidebar-muted-foreground",
            )}
          >
            {line}
          </span>
        </span>
      </Link>
    </li>
  );
}
