import type { EnvironmentConnectionPresentation } from "@t3tools/client-runtime/connection";

/** What the middle of a bot's page shows. */
export type BotChatPane = "chat" | "loading" | "offline" | "unreadable" | "start";

export type BotConnection = "connected" | "connecting" | "away";

/** A first try still counts as connecting, so a page load does not flash "offline". */
export function botConnection(
  phase: EnvironmentConnectionPresentation["phase"] | null,
): BotConnection {
  if (phase === "connected") return "connected";
  return phase === null || phase === "available" || phase === "connecting" ? "connecting" : "away";
}

/**
 * A new chat is offered only when the machine itself says there is none. While it is away, or
 * bot.json cannot be read, a missing chat means "not known here" and a second one would split it.
 */
export function botChatPane(input: {
  readonly connection: BotConnection;
  readonly botFile: "reading" | "read" | "unreadable";
  readonly threadId: string | null;
  readonly isMain: boolean;
  /** Whether the thread is known here. A cached one opens even while the machine is away. */
  readonly threadKnown: boolean;
  /** Whether the thread list is the machine's own right now, not a cached one. */
  readonly threadListLive: boolean;
}): BotChatPane {
  if (input.threadId !== null && input.threadKnown) return "chat";
  if (input.connection === "away") return "offline";
  if (input.connection === "connecting") return "loading";
  if (input.botFile !== "read") return input.botFile === "reading" ? "loading" : "unreadable";
  if (input.threadId === null) return "start";
  return input.threadListLive && input.isMain ? "start" : "loading";
}
