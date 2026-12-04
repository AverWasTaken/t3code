import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { resolveSidebarThreadStatus } from "../../Sidebar.logic";

/** What a bot is up to, from its threads and its machine connection. */
export type BotMood = "idle" | "thinking" | "working" | "needsYou" | "done" | "stuck" | "offline";

export type BotMoodThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "title"
  | "updatedAt"
  | "archivedAt"
  | "latestRun"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
>;

export interface BotMoodResult {
  readonly mood: BotMood;
  /** The thread the mood comes from, for the line under the bot's name. */
  readonly thread: BotMoodThread | null;
}

/** How long a finished run shows as "done" before the bot goes back to idle. */
export const BOT_DONE_WINDOW_MS = 10 * 60 * 1000;

const PRIORITY: Record<BotMood, number> = {
  needsYou: 6,
  stuck: 5,
  working: 4,
  thinking: 3,
  done: 2,
  idle: 1,
  offline: 0,
};

function threadMood(thread: BotMoodThread, isNewest: boolean, nowMs: number): BotMood {
  const status = resolveSidebarThreadStatus({
    ...thread,
    pendingBackgroundTasks: [],
  });
  switch (status) {
    case "approval":
    case "input":
    case "request":
      return "needsYou";
    case "working":
      return "working";
    case "preparing":
      return "thinking";
    case "failed":
    case "limited":
      // An old failure the bot has since moved past is not "stuck".
      return isNewest ? "stuck" : "idle";
    default: {
      const completedAt = thread.latestRun?.completedAt;
      if (isNewest && thread.latestRun?.status === "completed" && completedAt) {
        // `nowMs` is floored to the minute, so a run that just ended can look up to a minute ahead.
        const age = nowMs - Date.parse(completedAt);
        if (age > -60_000 && age < BOT_DONE_WINDOW_MS) return "done";
      }
      return "idle";
    }
  }
}

/**
 * A bot's mood from its machine connection and its threads: a pending approval or question
 * means it needs you, a running turn means working, a failed latest run means stuck.
 */
export function resolveBotMood(input: {
  readonly connected: boolean;
  readonly threads: readonly BotMoodThread[];
  readonly nowMs: number;
}): BotMoodResult {
  if (!input.connected) return { mood: "offline", thread: null };
  const live = input.threads.filter((thread) => thread.archivedAt === null);
  const newest = live.reduce<BotMoodThread | null>(
    (latest, thread) => (latest === null || thread.updatedAt > latest.updatedAt ? thread : latest),
    null,
  );
  let best: BotMoodResult = { mood: "idle", thread: null };
  for (const thread of live) {
    const mood = threadMood(thread, thread === newest, input.nowMs);
    if (PRIORITY[mood] > PRIORITY[best.mood]) best = { mood, thread };
  }
  return best;
}
