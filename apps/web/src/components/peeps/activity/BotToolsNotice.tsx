import { useAtomValue } from "@effect/atom-react";
import type { ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react";
import { MessageCircleWarningIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { useConnectedEnvironmentIds } from "~/state/environments";

import type { PeepsBot } from "../bots/botState";
import { ChatToolsDialog } from "./ChatToolsDialog";
import { ConfirmBotDialog } from "./ConfirmBot";
import { chatForeignQuery } from "./peepsApi";

const COPY = {
  chat: msg(
    "Bot tools are off in this chat, because something you didn't write came in. Chatting works as always.",
  ),
  unconfirmed: msg("Peeps isn't sure this is your bot, so it can't use bot tools yet."),
  moved: msg("This bot's folder changed, so it can't use bot tools until you check it."),
  look: msg("Take a look"),
} as const;

/** Says above a bot's chat that bot tools stopped there. Silent on machines that can't tell. */
export function BotToolsNotice({
  bot,
  threadId,
  onNewChat,
}: {
  readonly bot: PeepsBot;
  readonly threadId: ThreadId | null;
  readonly onNewChat: () => void;
}) {
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  if (!connected || threadId === null) return null;
  return <Notice key={threadId} bot={bot} threadId={threadId} onNewChat={onNewChat} />;
}

function Notice({
  bot,
  threadId,
  onNewChat,
}: {
  readonly bot: PeepsBot;
  readonly threadId: ThreadId;
  readonly onNewChat: () => void;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const answer = AsyncResult.getOrElse(
    useAtomValue(
      chatForeignQuery({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, threadId },
      }),
    ),
    () => null,
  );
  if (answer?.state !== "ready") return null;
  const unsure = answer.why === "unconfirmed" || answer.why === "moved" ? answer.why : null;
  if (unsure === null && answer.items.length === 0) return null;
  return (
    <div className="shrink-0 border-b p-2">
      <Alert role="status" variant="warning" size="compact">
        <MessageCircleWarningIcon />
        <AlertDescription>
          <span className="break-words">{m(unsure === null ? COPY.chat : COPY[unsure])}</span>
        </AlertDescription>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
            {m(COPY.look)}
          </Button>
        </AlertAction>
      </Alert>
      {unsure === null ? (
        <ChatToolsDialog
          bot={bot}
          threadId={threadId}
          open={open}
          onOpenChange={setOpen}
          onNewChat={onNewChat}
        />
      ) : (
        <ConfirmBotDialog bot={bot} open={open} onOpenChange={setOpen} />
      )}
    </div>
  );
}
