import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

/** What one bot's page owns, so the normal thread list can leave those threads out. */
export interface BotOwnedThreads {
  readonly mainThreadId: string | null;
  /** Titles of the schedules on the bot's project, used only while a run's link is unknown. */
  readonly scheduleTitles: ReadonlySet<string>;
  /** Whether a schedule started the thread; missing while that has not been read. */
  readonly startedBySchedule: ReadonlyMap<string, boolean>;
}

type OwnableThread = Pick<EnvironmentThreadShell, "id" | "projectId" | "title">;

/** Clients name threads with a bare uuid and agents with `mcp:`; only the server uses this form. */
export const maybeScheduledRun = (thread: Pick<OwnableThread, "id" | "projectId">): boolean =>
  thread.id.startsWith(`thread:project:${thread.projectId}:`);

/**
 * The message a thread began with. Only the first run says that, and a long transcript comes back
 * cut off, so null means "not in this answer".
 */
export function firstMessageId(
  projection: Pick<OrchestrationV2ThreadProjection, "runs">,
): string | null {
  return projection.runs.find((run) => run.ordinal === 1)?.userMessageId ?? null;
}

/** The server names a schedule's prompt after the schedule. */
export const isScheduleMessage = (messageId: string): boolean =>
  messageId.startsWith("scheduled-task-message:");

/**
 * True for a bot's own chat and its scheduled runs, and nothing else. Anything unsure is shown,
 * because a hidden thread looks lost.
 */
function isBotOwnedThread(thread: OwnableThread, owned: BotOwnedThreads): boolean {
  if (thread.id === owned.mainThreadId) return true;
  if (!maybeScheduledRun(thread)) return false;
  return owned.startedBySchedule.get(thread.id) ?? owned.scheduleTitles.has(thread.title);
}

/** The thread list without what bot pages own. `ownedByProject` has one entry per bot project. */
export function withoutBotOwnedThreads<
  T extends OwnableThread & Pick<EnvironmentThreadShell, "environmentId">,
>(
  threads: ReadonlyArray<T>,
  ownedByProject: ReadonlyMap<string, BotOwnedThreads>,
): ReadonlyArray<T> {
  if (ownedByProject.size === 0) return threads;
  return threads.filter((thread) => {
    const owned = ownedByProject.get(`${thread.environmentId}:${thread.projectId}`);
    return owned === undefined || !isBotOwnedThread(thread, owned);
  });
}
