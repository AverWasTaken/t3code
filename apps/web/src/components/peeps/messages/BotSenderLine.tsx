import type { ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";

import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { useBots, type PeepsBot } from "../bots/botState";
import { BotFace } from "../faces/BotFace";
import { botNameFor, botOfThread } from "./threadBots";
import { THREAD_LINK_CLASS } from "./threadSend";

export interface BotSender {
  readonly sender: ScopedThreadRef;
  /** Set when the sender is a bot. */
  readonly bot: PeepsBot | null;
  /** Null for a thread that was deleted or has not loaded. */
  readonly title: string | null;
  readonly linked: boolean;
}

/**
 * Who sent a message into this chat, for chats where a bot is on either end. Null leaves the row
 * to T3, which names the sender inside the folded message.
 */
export function useBotSender(
  sender: ScopedThreadRef | null,
  chat: ScopedThreadRef | null,
  title: string | undefined,
  canOpen: boolean,
): BotSender | null {
  const bots = useBots();
  const senderShell = useQuietThreadShell(sender);
  const chatShell = useQuietThreadShell(sender === null ? null : chat);
  if (sender === null || chat === null) return null;
  const viewer = { ...chat, projectId: chatShell?.projectId ?? null };
  const bot = botNameFor(
    bots,
    {
      environmentId: sender.environmentId,
      threadId: sender.threadId,
      projectId: senderShell?.projectId ?? null,
    },
    viewer,
  );
  if (bot === null && botOfThread(bots, viewer) === null) return null;
  return {
    sender,
    bot,
    title: bot?.file.name ?? (title || null),
    // Without a shell or a title the thread is gone, so there is nothing to open.
    linked: bot !== null || (canOpen && Boolean(title)),
  };
}

/**
 * T3 names the sender in the folded message and in a heading for screen readers. Where this line
 * shows, it is both, so the two beside it are hidden. Only a message right after this line matches.
 */
const HIDES_OTHER_SENDER =
  "[&+[data-user-message-bubble]>h3]:hidden [&+[data-user-message-bubble]>button>span:first-of-type]:hidden";

/** "Fix login sent a message", above the message another thread sent to a bot. */
export function BotSenderLine({ from }: { readonly from: BotSender | null }) {
  const gt = useGT();
  if (from === null) return null;
  const name = from.title ?? gt({ context: "unknown sender of a message" })`Another thread`;
  const { bot } = from;
  return (
    <h3
      className={cn(
        "me-1 flex min-w-0 max-w-[calc(80%-0.25rem)] items-center gap-1.5 text-xs font-normal text-muted-foreground",
        HIDES_OTHER_SENDER,
      )}
    >
      {bot === null ? null : (
        <BotFace spec={bot.file.face} size={20} showStatusDot={false} still className="shrink-0" />
      )}
      <span className="flex min-w-0 gap-1">
        <T>
          <Var>
            {!from.linked ? (
              <span className="min-w-0 truncate text-foreground">{name}</span>
            ) : bot !== null ? (
              <Link
                to="/bots/$environmentId/$projectId"
                params={{ environmentId: bot.environmentId, projectId: bot.projectId }}
                className={THREAD_LINK_CLASS}
              >
                {name}
              </Link>
            ) : (
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(from.sender)}
                className={THREAD_LINK_CLASS}
              >
                {name}
              </Link>
            )}
          </Var>{" "}
          <span className="shrink-0">sent a message</span>
        </T>
      </span>
    </h3>
  );
}
