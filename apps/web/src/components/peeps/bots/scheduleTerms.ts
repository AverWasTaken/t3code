import {
  scheduledTaskThreadMode,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";

import type { ScheduleTerms } from "../activity/peepsApi";

/** The same fields the server compares. */
export const termsOfTask = (task: ScheduledTask): ScheduleTerms => ({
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

/** Key order is the writer's business. */
export const stable = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );

const sameSchedule = (
  sent: ScheduledTaskUpsertInput["schedule"],
  saved: ScheduledTask["schedule"],
) => {
  if (sent.type === "once" && saved.type === "once") {
    return Date.parse(String(sent.runAt)) === Date.parse(saved.runAt);
  }
  return stable(sent) === stable(saved);
};

/**
 * Saving trusts what the owner saved, so only if the server's answer is that: an agent may have
 * changed the schedule in between.
 */
export const savedAsSent = (sent: ScheduledTaskUpsertInput, saved: ScheduledTask): boolean =>
  saved.prompt === sent.prompt.trim() &&
  saved.projectId === sent.projectId &&
  (saved.threadId ?? null) === (sent.threadId ?? null) &&
  scheduledTaskThreadMode(saved) === sent.threadMode &&
  saved.runtimeMode === sent.runtimeMode &&
  saved.interactionMode === sent.interactionMode &&
  stable(saved.workspaceStrategy) === stable(sent.workspaceStrategy) &&
  stable(saved.modelSelection) === stable(sent.modelSelection) &&
  sameSchedule(sent.schedule, saved.schedule);
