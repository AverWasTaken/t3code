import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { ThreadId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { Button } from "~/components/ui/button";

import { BotAdvanced } from "../bots/BotPanelSection";
import { useBotThreads, type PeepsBot } from "../bots/botState";
import { ACTIVITY_COPY, activityLine, refusalWords } from "./activityCopy";
import { ConfirmBotDialog } from "./ConfirmBot";
import { joinRepeats } from "./joinRepeats";
import { botActivityQuery, type ActivityItem } from "./peepsApi";

/** Half of what one request brings. */
const SHOWN = 50;

/** What a bot did with Peeps' own tools, newest first. Read from the machine the bot lives on. */
export function BotActivityPanel({
  bot,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  const newest = useAtomValue(
    botActivityQuery({
      environmentId: bot.environmentId,
      input: { projectId: bot.projectId, before: null },
    }),
  );
  const answer = AsyncResult.getOrElse(newest, () => null);
  const ready = answer?.state === "ready" ? answer : null;
  return (
    <div className="space-y-4">
      {ready === null ? null : (
        <p className="text-xs text-muted-foreground">{m(ACTIVITY_COPY.intro(bot.file.name))}</p>
      )}
      <ActivityPage bot={bot} before={null} connected={connected} onOpenThread={onOpenThread} />
      {connected && ready !== null && !ready.counts ? (
        <BotAdvanced label={m(ACTIVITY_COPY.advanced)}>
          <Unsure bot={bot} why={ready.why ?? "moved"} />
        </BotAdvanced>
      ) : null}
    </div>
  );
}

const Note = ({ children, alert }: { readonly children: string; readonly alert?: boolean }) => (
  <p
    role={alert ? "alert" : "status"}
    className={alert ? "text-xs text-warning-foreground" : "text-xs text-muted-foreground"}
  >
    {children}
  </p>
);

function ActivityPage({
  bot,
  before,
  connected,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly before: number | null;
  readonly connected: boolean;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const query = botActivityQuery({
    environmentId: bot.environmentId,
    input: { projectId: bot.projectId, before },
  });
  const result = useAtomValue(query);
  const refresh = useAtomRefresh(query);
  // Kept from the click on, so a new line on top does not move the pages below it.
  const [olderThan, setOlderThan] = useState<number | null>(null);
  const answer = AsyncResult.getOrElse(result, () => null);

  if (answer === null) {
    if (!connected) return <Note>{m(ACTIVITY_COPY.offline)}</Note>;
    if (result._tag !== "Failure") return <Note>{m(ACTIVITY_COPY.loading)}</Note>;
    return <Failed onTryAgain={refresh} />;
  }
  switch (answer.state) {
    case "older":
      return <Note>{m(ACTIVITY_COPY.older)}</Note>;
    case "not-a-bot":
      return <Note>{m(ACTIVITY_COPY.notABot)}</Note>;
    case "denied":
      return <Note>{m(ACTIVITY_COPY.denied)}</Note>;
    case "unavailable":
      return answer.reason === "newer" || answer.reason === "damaged" ? (
        <Note alert>{m(ACTIVITY_COPY[answer.reason])}</Note>
      ) : (
        <Failed onTryAgain={refresh} />
      );
    case "ready":
      break;
  }
  // More is fetched than shown, so lines that new ones push down stay listed above the older page.
  const items =
    olderThan === null
      ? answer.items.slice(0, SHOWN)
      : answer.items.filter((item) => item.id >= olderThan);
  const last = answer.items.length > SHOWN ? answer.items[SHOWN - 1]!.id : answer.next;
  const empty = answer.items.length === 0 && before === null;
  return (
    <>
      {empty ? (
        <Note>{m(connected ? ACTIVITY_COPY.empty : ACTIVITY_COPY.offlineEmpty)}</Note>
      ) : (
        <>
          {connected || before !== null ? null : <Note>{m(ACTIVITY_COPY.offlineOld)}</Note>}
          <ActivityLines bot={bot} items={items} onOpenThread={onOpenThread} />
        </>
      )}
      {olderThan !== null ? (
        <ActivityPage
          bot={bot}
          before={olderThan}
          connected={connected}
          onOpenThread={onOpenThread}
        />
      ) : last === null ? null : (
        <Button size="xs" variant="ghost" disabled={!connected} onClick={() => setOlderThan(last)}>
          {m(ACTIVITY_COPY.more)}
        </Button>
      )}
    </>
  );
}

/** The way out when Peeps doesn't count the folder as this bot. Only for whoever looks for it. */
function Unsure({ bot, why }: { readonly bot: PeepsBot; readonly why: string }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">
        {m(why === "unconfirmed" ? ACTIVITY_COPY.unconfirmed : ACTIVITY_COPY.moved)}
      </p>
      <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
        {m(ACTIVITY_COPY.check)}
      </Button>
      <ConfirmBotDialog bot={bot} open={open} onOpenChange={setOpen} />
    </div>
  );
}

function Failed({ onTryAgain }: { readonly onTryAgain: () => void }) {
  const m = useMessages();
  return (
    <div className="flex items-center justify-between gap-2">
      <Note alert>{m(ACTIVITY_COPY.failed)}</Note>
      <Button size="xs" variant="outline" onClick={onTryAgain}>
        {m(ACTIVITY_COPY.tryAgain)}
      </Button>
    </div>
  );
}

function ActivityLines({
  bot,
  items,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly items: readonly ActivityItem[];
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const threads = useBotThreads(bot);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00.000Z`);
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {joinRepeats(items).map(({ item, times }) => {
        const thread = threads.find((candidate) => candidate.id === item.threadId);
        return (
          <li key={item.id} className="space-y-0.5 px-3 py-2">
            <div className="flex items-baseline gap-2">
              <p className="min-w-0 flex-1 break-words text-sm">
                {m(activityLine(item))}
                {times === 1 ? null : (
                  <span className="text-muted-foreground">
                    {" · "}
                    {m(ACTIVITY_COPY.times(times))}
                  </span>
                )}
              </p>
              <time
                dateTime={item.at}
                className="shrink-0 text-xs tabular-nums text-muted-foreground"
              >
                {formatRelativeTimeLabel(item.at, now, m)}
              </time>
            </div>
            {item.kind === "bot.refused" ? (
              <p className="text-xs text-muted-foreground">
                {m(ACTIVITY_COPY.because(m(refusalWords(item.result))))}
              </p>
            ) : null}
            {thread === undefined ? null : (
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate text-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground pointer-coarse:min-h-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onOpenThread(thread.id)}
              >
                {m(
                  thread.id === bot.file.mainThreadId
                    ? ACTIVITY_COPY.inMainChat
                    : ACTIVITY_COPY.openChat(thread.title),
                )}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
