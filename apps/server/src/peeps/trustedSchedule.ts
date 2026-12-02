// @effect-diagnostics nodeBuiltinImport:off - a plain sha256, so the judges stay synchronous.
import { scheduledTaskThreadMode } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as NodeCrypto from "node:crypto";

import type { Message, Run, StartedModes, Task, Thread } from "./upstream.ts";

export const sha = (text: string) =>
  NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");

/** The same text for the same value, whatever order its keys were written in. */
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner)
            .filter(([, entry]) => entry !== undefined)
            .toSorted(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );

/** Everything the owner agrees to, as T3 stores it. The app sends back what it showed. */
export interface ScheduleTerms {
  readonly prompt: string;
  readonly projectId: string;
  readonly threadId: string | null;
  readonly threadMode: string;
  readonly runtimeMode: string;
  readonly interactionMode: string;
  readonly workspaceStrategy: unknown;
  readonly modelSelection: unknown;
  readonly schedule: unknown;
}

export interface TrustedSchedule {
  readonly taskId: string;
  readonly terms: ScheduleTerms;
  readonly confirmedAt: string;
  /** What the owner had agreed to before, and until when. Runs of that time stay theirs. */
  readonly earlier: readonly { readonly terms: ScheduleTerms; readonly until: number }[];
}

/**
 * What the owner had agreed to when a message was written. By the message and not its run: an agent
 * can move a waiting message into an older one, and T3 dates it anew then.
 */
export const termsAt = (trusted: TrustedSchedule, message: Message): readonly ScheduleTerms[] => [
  trusted.terms,
  ...trusted.earlier
    .filter((one) => DateTime.toEpochMillis(message.createdAt) <= one.until)
    .map((one) => one.terms),
];

/** A chat the schedule runs in, instead of one of its own. T3 then takes the chat's mode and model. */
export const runsInChat = (terms: ScheduleTerms) => terms.threadMode !== "new_thread";

export const termsOf = (task: Task): ScheduleTerms => ({
  prompt: task.prompt,
  projectId: task.projectId,
  threadId: task.threadId,
  threadMode: scheduledTaskThreadMode(task),
  runtimeMode: task.runtimeMode,
  interactionMode: task.interactionMode,
  workspaceStrategy: task.workspaceStrategy,
  modelSelection: task.modelSelection,
  schedule: task.schedule,
});

export const sameTerms = (a: ScheduleTerms, b: ScheduleTerms) => canonical(a) === canonical(b);

/**
 * Only runs in the bot's own folder can be compared afterwards: T3 makes up the path and branch of a
 * worktree for each run.
 */
export const canBeTrusted = (terms: ScheduleTerms) =>
  canonical(terms.workspaceStrategy) === canonical({ type: "root" });

/** The chat is one this schedule may speak in. */
export const mayActIn = (terms: ScheduleTerms, thread: Thread) =>
  terms.projectId === thread.projectId &&
  (runsInChat(terms) ? terms.threadId === thread.id : thread.worktreePath === null);

/**
 * What ran is what the owner agreed to. The live row proves nothing: any agent can edit a schedule,
 * let it fire and edit it back. A web call's own text never matches.
 */
export const ranAsTrusted = (
  trusted: TrustedSchedule,
  input: {
    readonly thread: Thread;
    readonly message: Message;
    readonly run: Run;
    readonly modes: StartedModes | undefined;
    /** The schedule started this thread, so its model and modes are the schedule's. */
    readonly startedThread: boolean;
  },
) =>
  input.message.attachments.length === 0 &&
  input.message.context === undefined &&
  termsAt(trusted, input.message).some(
    (terms) =>
      mayActIn(terms, input.thread) &&
      input.message.text === terms.prompt &&
      (runsInChat(terms) ||
        (input.startedThread &&
          input.modes?.runtimeMode === terms.runtimeMode &&
          input.modes.interactionMode === terms.interactionMode &&
          canonical(input.run.modelSelection) === canonical(terms.modelSelection))),
  );
