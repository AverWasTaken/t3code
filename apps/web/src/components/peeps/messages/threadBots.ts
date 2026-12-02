import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import {
  EnvironmentId,
  ThreadId,
  type OrchestrationV2TurnItem,
  type ProjectId,
} from "@t3tools/contracts";

import type { PeepsBot } from "../bots/botState";

export interface PlacedThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null while the thread is unknown here: deleted, not loaded, or on a machine that is away. */
  readonly projectId: ProjectId | null;
}

const inBotProject = (bot: PeepsBot, thread: PlacedThread): boolean =>
  bot.environmentId === thread.environmentId && bot.projectId === thread.projectId;

const isMainChat = (bot: PeepsBot, thread: PlacedThread): boolean =>
  bot.environmentId === thread.environmentId && bot.file.mainThreadId === thread.threadId;

/** The bot whose folder the thread lives in. Its main chat counts even before its shell loads. */
export function botOfThread(bots: readonly PeepsBot[], thread: PlacedThread): PeepsBot | null {
  return bots.find((bot) => isMainChat(bot, thread) || inBotProject(bot, thread)) ?? null;
}

/**
 * The bot to name `thread` after, as seen from the chat `viewer`. A bot's own side threads keep
 * their titles inside that bot's chats, or every message there would come from the bot itself.
 */
export function botNameFor(
  bots: readonly PeepsBot[],
  thread: PlacedThread,
  viewer: PlacedThread | null,
): PeepsBot | null {
  const bot = botOfThread(bots, thread);
  if (bot === null || isMainChat(bot, thread)) return bot;
  return viewer !== null && botOfThread(bots, viewer) === bot ? null : bot;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The thread a "send to a thread" tool call goes to, in the shape T3's `threadReadTarget` uses. */
export function threadSendTarget(
  item: OrchestrationV2TurnItem | undefined,
  sourceEnvironmentId: EnvironmentId,
) {
  if (item?.type !== "dynamic_tool" || resolveT3McpToolId(item.toolName) !== "t3_thread_send") {
    return null;
  }
  const input = asRecord(item.input);
  const args = asRecord(input?.args) ?? input;
  // A long message arrives as a summary without the id, but the result still carries it.
  const id =
    text(args?.threadId) || text(compactDynamicToolOutput(item.output, item.toolName)?.threadId);
  if (id === "") return null;
  const environmentId = text(args?.environmentId);
  return {
    ref: {
      environmentId: environmentId === "" ? sourceEnvironmentId : EnvironmentId.make(environmentId),
      threadId: ThreadId.make(id),
    },
    title: null,
  };
}
