import {
  CommandId,
  scheduledTaskThreadMode,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  type ThreadId,
} from "@t3tools/contracts";

import { msg } from "gt-react";

import { m } from "../../../i18n/messages";
import type { When } from "../when/parseWhen";
import { draftFromSchedule } from "./botSchedule";

/**
 * The server makes a task's id from the id of the command that created it, so the id says which
 * screen a task came from. Titles and prompts can be edited by a bot.
 */
const REMINDER_COMMAND = "peeps-reminder:";
const WEB_COMMAND = "peeps-web:";
const TASK_ID = "scheduled-task:";

export const isReminderTask = (task: Pick<ScheduledTask, "id">) =>
  task.id.startsWith(`${TASK_ID}${REMINDER_COMMAND}`);

/** One web address per bot: every client makes the same id for it. */
const webCommandId = (projectId: ProjectId) => CommandId.make(`${WEB_COMMAND}${projectId}`);

const hasWebAddressId = (task: Pick<ScheduledTask, "id" | "projectId">) =>
  task.id === `${TASK_ID}${webCommandId(task.projectId)}`;

/** A bot can edit the task into another kind; then it is an ordinary entry in the list. */
export const isWebAddressTask = (task: Pick<ScheduledTask, "id" | "projectId" | "schedule">) =>
  task.schedule.type === "webhook" && hasWebAddressId(task);

export interface BotTasks {
  /** The repeating schedule the Schedule form edits. */
  readonly schedule: ScheduledTask | null;
  readonly webAddress: ScheduledTask | null;
  /** Reminders, and everything the bot set up itself; what runs next comes first. */
  readonly others: readonly ScheduledTask[];
}

/** What belongs to a bot: tasks in its folder, and tasks that post into one of its chats. */
export function botTasks(
  tasks: readonly ScheduledTask[],
  bot: { readonly projectId: ProjectId },
  ownThreadIds: ReadonlySet<string>,
): BotTasks {
  const own = tasks.filter(
    (task) =>
      task.projectId === bot.projectId ||
      (task.threadId !== null && ownThreadIds.has(task.threadId)),
  );
  const webAddress = own.find(isWebAddressTask) ?? null;
  const schedule =
    own.find(
      (task) =>
        task.createdBy === "user" &&
        task.projectId === bot.projectId &&
        !isReminderTask(task) &&
        !hasWebAddressId(task) &&
        scheduledTaskThreadMode(task) === "new_thread" &&
        draftFromSchedule(task.schedule) !== null,
    ) ?? null;
  const others = own
    .filter((task) => task !== webAddress && task !== schedule)
    .toSorted((a, b) => {
      if (a.nextRunAt === b.nextRunAt) return a.createdAt < b.createdAt ? -1 : 1;
      if (a.nextRunAt === null) return 1;
      if (b.nextRunAt === null) return -1;
      return Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt);
    });
  return { schedule, webAddress, others };
}

export type TaskState =
  | "blocked"
  | "paused"
  | "failed"
  | "running"
  | "sent"
  | "due"
  | "scheduled"
  | "waitingForCall";

/** What a row says about a task. A one-time task stays until the bot has finished its turn. */
export function taskState(task: ScheduledTask, nowMs: number): TaskState {
  if (task.blockedByPolicy !== undefined) return "blocked";
  if (!task.enabled) return "paused";
  if (task.lastRunStatus === "running") return "running";
  if (task.schedule.type === "webhook") return "waitingForCall";
  if (task.nextRunAt === null) {
    if (task.lastRunStatus === "failed") return "failed";
    return task.lastRunStatus === "succeeded" ? "sent" : "due";
  }
  return Date.parse(task.nextRunAt) <= nowMs ? "due" : "scheduled";
}

/** Who set a task up. A bot's own tool stores `agent`; an edit by anyone keeps it. */
export const setByBot = (task: Pick<ScheduledTask, "createdBy">) => task.createdBy === "agent";

export function scheduleOfWhen(when: When): ScheduledTaskUpsertInput["schedule"] {
  switch (when.kind) {
    case "once":
      return { type: "once", runAt: new Date(when.at).toISOString() };
    case "interval":
      return { type: "interval", everyMs: when.everyMs };
    case "weekly":
      return {
        type: "fixed_time",
        timeOfDay: when.time,
        // The server reads "no weekdays" as every day.
        ...(when.weekdays.length === 7 ? {} : { weekdays: when.weekdays }),
      };
  }
}

/** What the bot is told when a reminder fires. A job is sent as it was typed. */
export function reminderPrompt(input: {
  readonly what: string;
  readonly remind: boolean;
  /** YYYY-MM-DD in the owner's zone. */
  readonly setOn: string;
}): string {
  if (!input.remind) return input.what;
  const subject = input.what === "" ? "I didn't say what about." : input.what;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- read by the bot, not shown as UI
  return `Reminder: ${subject}\n\nI asked for this reminder on ${input.setOn}. Remind me now in one or two lines. Don't start the work itself unless I ask.`;
}

const shorten = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

export function reminderUpsert(input: {
  readonly requestId: string;
  readonly projectId: ProjectId;
  readonly when: When;
  readonly what: string;
  readonly remind: boolean;
  readonly setOn: string;
  readonly model: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  /** The bot's chat; null starts a new thread for each run. */
  readonly threadId: ThreadId | null;
}): ScheduledTaskUpsertInput {
  const title = shorten(input.what.split("\n")[0]!, 60);
  return {
    commandId: CommandId.make(`${REMINDER_COMMAND}${input.requestId}`),
    title: !input.remind
      ? title
      : title === ""
        ? m(msg("Reminder"))
        : m(msg`Reminder: ${{ title }}`),
    prompt: reminderPrompt(input),
    enabled: true,
    schedule: scheduleOfWhen(input.when),
    projectId: input.projectId,
    threadId: input.threadId,
    threadMode: input.threadId === null ? "new_thread" : "continue",
    workspaceStrategy: { type: "root" },
    modelSelection: input.model,
    runtimeMode: input.runtimeMode,
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
  };
}

const CALLER_TEXT = "\n\nWhat the caller sent:\n{{body}}";

export interface WebAddressDraft {
  readonly job: string;
  /** Give the bot the text of the call. Off, a caller can only start the job. */
  readonly callerText: boolean;
  readonly mode: RuntimeMode;
}

export const CAREFUL_MODE: RuntimeMode = "approval-required";

export const EMPTY_WEB_DRAFT: WebAddressDraft = {
  job: "",
  callerText: false,
  mode: CAREFUL_MODE,
};

export function webAddressDraft(task: ScheduledTask | null): WebAddressDraft {
  if (task === null) return EMPTY_WEB_DRAFT;
  const callerText = task.prompt.endsWith(CALLER_TEXT.trimEnd());
  return {
    job: callerText ? task.prompt.slice(0, -CALLER_TEXT.length).trimEnd() : task.prompt,
    callerText,
    mode: task.runtimeMode,
  };
}

/** True when the job text itself pulls in parts of the call, such as `{{body.title}}`. */
export const usesCallerText = (draft: WebAddressDraft) =>
  draft.callerText || /\{\{[^{}]*\}\}/.test(draft.job);

/** A run bound to a chat has that chat's permissions, whatever the task says. */
export const webRunsCareful = (
  task: Pick<ScheduledTask, "runtimeMode" | "threadId" | "threadMode">,
) => task.runtimeMode === CAREFUL_MODE && webRunsAlone(task);

export const webRunsAlone = (task: Pick<ScheduledTask, "threadId" | "threadMode">) =>
  task.threadId === null && scheduledTaskThreadMode(task) === "new_thread";

export function webAddressUpsert(input: {
  readonly existing: ScheduledTask | null;
  readonly botName: string;
  readonly projectId: ProjectId;
  readonly draft: WebAddressDraft;
  readonly enabled: boolean;
  readonly model: ModelSelection;
}): ScheduledTaskUpsertInput {
  const { existing, draft } = input;
  // A signature check made in T3's own settings stays; filters and dedupe are kept when left out.
  const kept = existing?.schedule.type === "webhook" ? existing.schedule : null;
  return {
    ...(existing === null
      ? { commandId: webCommandId(input.projectId) }
      : { id: existing.id, requireExisting: true }),
    title: existing?.title ?? m(msg`${{ bot: input.botName }}: web address`),
    prompt: `${draft.job.trim()}${draft.callerText ? CALLER_TEXT : ""}`,
    enabled: input.enabled,
    schedule: {
      type: "webhook",
      signature: kept?.signature ?? null,
      maxDeliveryAgeMinutes: kept?.maxDeliveryAgeMinutes ?? null,
    },
    projectId: input.projectId,
    // A thread of its own for each call, so a caller never talks into the owner's chat.
    threadId: null,
    unbindThread: true,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: input.model,
    runtimeMode: draft.mode,
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
  };
}
