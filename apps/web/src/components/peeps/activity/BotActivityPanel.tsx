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
import { botActivityQuery, botIdentityQuery, type ActivityItem } from "./peepsApi";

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
  const answered = AsyncResult.getOrElse(newest, () => null)?.state === "ready";
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{m(ACTIVITY_COPY.intro(bot.file.name))}</p>
      <ActivityPage bot={bot} before={null} connected={connected} onOpenThread={onOpenThread} />
      {connected && answered ? <Chats bot={bot} onOpenThread={onOpenThread} /> : null}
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
  const [older, setOlder] = useState(false);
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
  return (
    <>
      {!connected && before === null ? <Note>{m(ACTIVITY_COPY.offlineOld)}</Note> : null}
      {answer.items.length === 0 && before === null ? (
        <p className="text-sm">{m(ACTIVITY_COPY.empty)}</p>
      ) : (
        <ActivityLines bot={bot} items={answer.items} onOpenThread={onOpenThread} />
      )}
      {answer.next === null ? null : older ? (
        <ActivityPage
          bot={bot}
          before={answer.next}
          connected={connected}
          onOpenThread={onOpenThread}
        />
      ) : (
        <Button size="xs" variant="ghost" disabled={!connected} onClick={() => setOlder(true)}>
          {m(ACTIVITY_COPY.more)}
        </Button>
      )}
    </>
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
      {items.map((item) => {
        const thread = threads.find((candidate) => candidate.id === item.threadId);
        const refused = item.kind === "bot.refused";
        return (
          <li key={item.id} className="space-y-0.5 px-3 py-2">
            <div className="flex items-baseline gap-2">
              <p className="min-w-0 flex-1 break-words text-sm">{m(activityLine(item))}</p>
              <time
                dateTime={item.at}
                className="shrink-0 text-xs tabular-nums text-muted-foreground"
              >
                {formatRelativeTimeLabel(item.at, now, m)}
              </time>
            </div>
            {refused ? (
              <p className="text-xs text-warning-foreground">
                {m(ACTIVITY_COPY.because(m(refusalWords(item.result))))}
              </p>
            ) : null}
            {thread === undefined ? null : (
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate text-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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

function Chats({
  bot,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <BotAdvanced label={m(ACTIVITY_COPY.advanced)} open={open} onOpenChange={setOpen}>
      {open ? <ChatList bot={bot} onOpenThread={onOpenThread} /> : null}
    </BotAdvanced>
  );
}

function ChatList({
  bot,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const threads = useBotThreads(bot);
  const query = botIdentityQuery({
    environmentId: bot.environmentId,
    input: { projectId: bot.projectId },
  });
  const result = useAtomValue(query);
  const refresh = useAtomRefresh(query);
  const answer = AsyncResult.getOrElse(result, () => null);
  if (answer === null) {
    return result._tag === "Failure" ? (
      <Failed onTryAgain={refresh} />
    ) : (
      <Note>{m(ACTIVITY_COPY.loading)}</Note>
    );
  }
  // The list above already says why there is nothing to show.
  if (answer.state !== "ready") return <Note>{m(ACTIVITY_COPY.failed)}</Note>;
  const known = answer.chats.flatMap((chat) => {
    const thread = threads.find((candidate) => candidate.id === chat.threadId);
    return thread === undefined ? [] : [{ ...chat, thread }];
  });
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{m(ACTIVITY_COPY.chats)}</h3>
      <p className="text-xs text-muted-foreground">{m(ACTIVITY_COPY.chatsHint)}</p>
      {answer.counts ? null : <Note alert>{m(ACTIVITY_COPY.moved)}</Note>}
      {known.length === 0 ? (
        <p className="text-xs text-muted-foreground">{m(ACTIVITY_COPY.noChats)}</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {known.map(({ thread, counts, why }) => (
            <li key={thread.id} className="space-y-0.5 px-3 py-2">
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate text-start text-sm underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onOpenThread(thread.id)}
              >
                {thread.id === bot.file.mainThreadId ? m(ACTIVITY_COPY.mainChat) : thread.title}
              </button>
              <p className="text-xs text-muted-foreground">
                {m(
                  counts
                    ? ACTIVITY_COPY.counts
                    : ACTIVITY_COPY.countsNot(m(refusalWords(why ?? ""))),
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
