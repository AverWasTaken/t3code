import {
  scheduledTaskThreadMode,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";

import { isModeAbove } from "./permissionCopy";

/** Schedules whose runs would be stopped. One that runs in a chat has that chat's mode. */
export const schedulesAbove = (
  tasks: readonly ScheduledTask[],
  projectId: string,
  mode: RuntimeMode,
): readonly ScheduledTask[] =>
  tasks.filter(
    (task) =>
      task.projectId === projectId &&
      scheduledTaskThreadMode(task) === "new_thread" &&
      isModeAbove(task.runtimeMode, mode),
  );

/** The same schedule with another mode, and nothing else changed. */
export const withMode = (task: ScheduledTask, runtimeMode: RuntimeMode): ScheduledTaskUpsertInput =>
  ({
    id: task.id,
    requireExisting: true,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    schedule:
      task.schedule.type === "webhook"
        ? {
            type: "webhook",
            // Filters and the rest stay when they are left out.
            signature: task.schedule.signature ?? null,
            maxDeliveryAgeMinutes: task.schedule.maxDeliveryAgeMinutes ?? null,
          }
        : task.schedule,
    projectId: task.projectId,
    threadId: task.threadId,
    threadMode: scheduledTaskThreadMode(task),
    workspaceStrategy: task.workspaceStrategy,
    modelSelection: task.modelSelection,
    runtimeMode,
    interactionMode: task.interactionMode,
  }) as ScheduledTaskUpsertInput;
