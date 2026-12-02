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
    "Bot tools (like looking up your other bots) are off in this chat, because something you didn't write came in. Chatting still works.",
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
  // Which one was opened: the other must not take its place under the pointer.
  const [open, setOpen] = useState<"chat" | "bot" | null>(null);
  const answer = AsyncResult.getOrElse(
    useAtomValue(
      chatForeignQuery({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, threadId },
      }),
    ),
    () => null,
  );
  if (answer?.state !== "ready") {
    if (open !== null) setOpen(null);
    return null;
  }
  const unsure = answer.why === "unconfirmed" || answer.why === "moved" ? answer.why : null;
  if (unsure === null && answer.items.length === 0) {
    if (open !== null) setOpen(null);
    return null;
  }
  return (
    <>
      <Alert role="group" variant="warning" size="compact">
        <MessageCircleWarningIcon />
        <AlertDescription>
          <span role="status" className="break-words">
            {m(unsure === null ? COPY.chat : COPY[unsure])}
          </span>
        </AlertDescription>
        <AlertAction>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setOpen(unsure === null ? "chat" : "bot")}
          >
            {m(COPY.look)}
          </Button>
        </AlertAction>
      </Alert>
      <ChatToolsDialog
        bot={bot}
        threadId={threadId}
        open={open === "chat"}
        onOpenChange={(next) => setOpen(next ? "chat" : null)}
        onNewChat={onNewChat}
      />
      <ConfirmBotDialog
        bot={bot}
        open={open === "bot"}
        onOpenChange={(next) => setOpen(next ? "bot" : null)}
      />
    </>
  );
}
