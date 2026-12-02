import type { ThreadId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { HandIcon } from "lucide-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";

import { resolveBotMood } from "./botMood";
import { useBotThreads, type PeepsBot } from "./botState";

const WAITING_COPY = {
  one: (title: string, since: string) =>
    msg`“${{ title }}” is waiting for your answer (${{ since }}).`,
  open: msg({ context: "open a run that waits for an answer" })`Answer`,
};

/**
 * Says which runs wait for the owner. A run nobody is watching would otherwise sit at its question
 * without a word.
 */
export function BotWaitingNotice({
  bot,
  shownThreadId,
  onOpen,
}: {
  readonly bot: PeepsBot;
  /** The chat on screen already shows its own question. */
  readonly shownThreadId: ThreadId | null;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  // Nothing can be answered on a machine that is offline; the page's header says it is.
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  const waiting = useBotThreads(bot).filter(
    (thread) =>
      thread.id !== shownThreadId &&
      resolveBotMood({ connected: true, threads: [thread], nowMs }).mood === "needsYou",
  );
  if (!connected || waiting.length === 0) return null;
  return (
    <div className="max-h-40 shrink-0 space-y-2 overflow-y-auto border-b p-2">
      {waiting.map((thread) => (
        <Alert key={thread.id} role="status" variant="warning" size="compact">
          <HandIcon />
          <AlertDescription>
            <span className="break-words">
              {m(
                WAITING_COPY.one(thread.title, formatRelativeTimeLabel(thread.updatedAt, nowMs, m)),
              )}
            </span>
          </AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" onClick={() => onOpen(thread.id)}>
              {m(WAITING_COPY.open)}
            </Button>
          </AlertAction>
        </Alert>
      ))}
    </div>
  );
}
