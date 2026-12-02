// @effect-diagnostics nodeBuiltinImport:off - a plain sha256, so the judges stay synchronous.
import { scheduledTaskThreadMode } from "@t3tools/contracts";
import * as NodeCrypto from "node:crypto";

import type { Message, Task, Thread } from "./upstream.ts";

const sha = (text: string) => NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");

export interface TrustedSchedule {
  readonly taskId: string;
  readonly projectId: string;
  /** Null: runs start their own thread, or the first run binds one. */
  readonly threadId: string | null;
  /** A one-time task deletes its own row when it has run. */
  readonly once: boolean;
  readonly promptSha: string;
  readonly digest: string;
}

/** What the owner agreed to. The time of day is left out: limits watch how often a bot is started. */
const digestOf = (task: Task) =>
  sha(
    JSON.stringify([
      1,
      task.prompt,
      task.runtimeMode,
      task.interactionMode,
      task.projectId,
      scheduledTaskThreadMode(task),
      task.workspaceStrategy,
      task.schedule.type,
    ]),
  );

export const trustOf = (task: Task): TrustedSchedule => ({
  taskId: task.id,
  projectId: task.projectId,
  threadId: task.threadId,
  once: task.schedule.type === "once",
  promptSha: sha(task.prompt),
  digest: digestOf(task),
});

/** The thread a trusted schedule may act in. `task` is the live row, null when it is gone. */
export function mayActIn(
  trusted: TrustedSchedule | undefined,
  task: Task | null,
  thread: Thread,
): boolean {
  if (trusted === undefined || trusted.projectId !== thread.projectId) return false;
  if (trusted.threadId !== null && trusted.threadId !== thread.id) return false;
  if (task === null) return trusted.once;
  if (digestOf(task) !== trusted.digest) return false;
  return task.threadId === trusted.threadId || task.threadId === thread.id;
}

/**
 * The message is the words the owner agreed to. Any agent can edit a schedule, let it fire and edit
 * it back, so the live row alone proves nothing. A web call's own text never matches.
 */
export const saysWhatWasTrusted = (trusted: TrustedSchedule, message: Message) =>
  sha(message.text) === trusted.promptSha &&
  message.attachments.length === 0 &&
  message.context === undefined;
