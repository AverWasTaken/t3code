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

/** The server marks the prompt a schedule sent. A run is a thread that began with one. */
export function startedBySchedule(
  projection: Pick<OrchestrationV2ThreadProjection, "messages">,
): boolean {
  const first = projection.messages.find((message) => message.role === "user");
  return first?.scheduledTaskId !== undefined;
}

/**
 * True for a bot's own chat and its scheduled runs, and nothing else. Anything unsure is shown,
 * because a hidden thread looks lost.
 */
export function isBotOwnedThread(thread: OwnableThread, owned: BotOwnedThreads): boolean {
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
