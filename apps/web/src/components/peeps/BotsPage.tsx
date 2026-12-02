import { Link } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { useEnvironmentIdentities } from "~/state/environments";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";

import { BotFace } from "./faces/BotFace";
import { specFromName } from "./faces/faceSpec";
import { botStatusLine, BOT_OFFLINE, BOT_READY } from "./bots/botCopy";
import { useBotMood, useBots, type PeepsBot } from "./bots/botState";
import { CreateBotDialogHost, openCreateBot } from "./bots/CreateBotDialog";
import { AllBots } from "./permissions/AllBots";
import { useBotPause } from "./permissions/botPause";
import { PausedElsewhere } from "./permissions/PausedElsewhere";
import { PERMISSION_COPY } from "./permissions/permissionCopy";

const BOTS_PAGE_COPY = {
  title: msg({ context: "page of named AI helpers" })`Bots`,
  newBot: msg("New bot"),
  emptyTitle: msg("Make a bot"),
  emptyBody: msg(
    "A bot is a helper with a name, a face, and a memory. It can chat with you, work across your threads, and run jobs on a schedule.",
  ),
} as const;

const EMPTY_FACES = [
  specFromName("Momo", "mochi"),
  specFromName("Juju", "jelly"),
  specFromName("Sprig", "critter"),
];

export function BotsPage() {
  const m = useMessages();
  const bots = useBots();
  const identities = useEnvironmentIdentities();
  const shown = new Set<string>(bots.map((bot) => bot.projectId));
  const groups = identities
    .map((identity) => ({
      identity,
      bots: bots
        .filter((bot) => bot.environmentId === identity.environmentId)
        .toSorted((a, b) => a.file.name.localeCompare(b.file.name)),
    }))
    .filter((group) => group.bots.length > 0);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{m(BOTS_PAGE_COPY.title)}</h1>
        <AllBots bots={bots} />
        <Button size="sm" onClick={() => openCreateBot()}>
          <PlusIcon />
          {m(BOTS_PAGE_COPY.newBot)}
        </Button>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto max-w-4xl space-y-3 px-4 pt-6 empty:hidden">
          {identities.map((identity) => (
            <PausedElsewhere
              key={identity.environmentId}
              environmentId={identity.environmentId}
              shown={shown}
            />
          ))}
        </div>
        {bots.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
            <div className="flex items-end gap-3">
              {EMPTY_FACES.map((face) => (
                <BotFace key={face.seed} spec={face} size={72} />
              ))}
            </div>
            <h2 className="text-lg font-medium">{m(BOTS_PAGE_COPY.emptyTitle)}</h2>
            <p className="text-sm text-muted-foreground">{m(BOTS_PAGE_COPY.emptyBody)}</p>
            <Button onClick={() => openCreateBot()}>
              <PlusIcon />
              {m(BOTS_PAGE_COPY.newBot)}
            </Button>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-8 px-4 py-6">
            {groups.map((group) => (
              <section key={group.identity.environmentId} className="space-y-3">
                <h2 className="text-xs font-medium text-muted-foreground">
                  {group.identity.label}
                </h2>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {group.bots.map((bot) => (
                    <BotCard key={bot.key} bot={bot} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
      <CreateBotDialogHost />
    </SidebarInset>
  );
}

function BotCard({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const { mood, thread } = useBotMood(bot);
  const paused = useBotPause(bot) !== null;
  return (
    <li>
      <Link
        to="/bots/$environmentId/$projectId"
        params={{ environmentId: bot.environmentId, projectId: bot.projectId }}
        className={cn(
          "flex items-center gap-3 rounded-xl border bg-card p-3 hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [--bot-face-ring:var(--card)]",
          mood === "offline" && "opacity-70",
        )}
      >
        <BotFace spec={bot.file.face} size={48} mood={mood} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{bot.file.name}</span>
          <span
            className={cn(
              "truncate text-xs",
              mood === "needsYou" || paused
                ? "text-warning-foreground"
                : mood === "stuck"
                  ? "text-destructive-foreground"
                  : "text-muted-foreground",
            )}
          >
            {m(
              paused && mood !== "needsYou"
                ? PERMISSION_COPY.paused
                : (botStatusLine(mood, thread, bot.file.mainThreadId) ??
                    (mood === "offline" ? BOT_OFFLINE : BOT_READY)),
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}
