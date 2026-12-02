import type {
  ModelSelection,
  ProjectId,
  RuntimeMode,
  ScheduledTask,
  ScheduledTaskId,
  ScheduledTaskUpsertInput,
} from "@t3tools/contracts";

/** The simple schedule picker: some weekdays at a time, or every few hours. */
export type BotScheduleDraft =
  | {
      readonly kind: "days";
      /** 0 = Sunday ... 6 = Saturday, as the server counts them. */
      readonly weekdays: readonly number[];
      readonly time: string;
    }
  | { readonly kind: "hours"; readonly everyHours: number };

const WEEKDAYS = [1, 2, 3, 4, 5] as const;
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export const DEFAULT_BOT_SCHEDULE: BotScheduleDraft = {
  kind: "days",
  weekdays: WEEKDAYS,
  time: "09:00",
};

const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export const isValidScheduleTime = (time: string) => TIME_PATTERN.test(time);

export function scheduleFromDraft(draft: BotScheduleDraft): ScheduledTaskUpsertInput["schedule"] {
  if (draft.kind === "hours") {
    const hours = Math.min(24 * 7, Math.max(1, Math.round(draft.everyHours)));
    return { type: "interval", everyMs: hours * 60 * 60 * 1000 };
  }
  const weekdays = [...new Set(draft.weekdays)].filter((day) => day >= 0 && day <= 6).toSorted();
  return {
    type: "fixed_time",
    timeOfDay: draft.time,
    // The server reads "no weekdays" as every day.
    ...(weekdays.length === 0 || weekdays.length === 7 ? {} : { weekdays }),
  };
}

/** Reads a stored schedule back into the picker; null when the picker cannot show it. */
export function draftFromSchedule(schedule: ScheduledTask["schedule"]): BotScheduleDraft | null {
  if (schedule.type === "interval") {
    const hours = schedule.everyMs / (60 * 60 * 1000);
    return Number.isInteger(hours) && hours >= 1 ? { kind: "hours", everyHours: hours } : null;
  }
  if (schedule.type === "fixed_time") {
    return {
      kind: "days",
      weekdays: schedule.weekdays?.length ? [...schedule.weekdays] : [...ALL_DAYS],
      time: schedule.timeOfDay,
    };
  }
  return null;
}

/** Most hands-off mode the bot's provider offers; unattended runs have nobody to click "allow". */
export function unattendedRuntimeMode(supported: readonly RuntimeMode[] | undefined): {
  readonly mode: RuntimeMode;
  readonly downgraded: boolean;
} {
  if (supported === undefined || supported.includes("auto")) {
    return { mode: "auto", downgraded: false };
  }
  const fallback =
    (["auto-accept-edits", "approval-required"] as const).find((mode) =>
      supported.includes(mode),
    ) ??
    supported[0] ??
    "approval-required";
  return { mode: fallback, downgraded: true };
}

export function botScheduleTitle(botName: string, prompt: string): string {
  const firstLine = prompt.trim().split("\n")[0] ?? "";
  const short = firstLine.length > 48 ? `${firstLine.slice(0, 47).trimEnd()}…` : firstLine;
  return `${botName}: ${short}`;
}

export function botScheduleUpsert(input: {
  readonly existing: { readonly id: ScheduledTaskId; readonly title: string } | null;
  readonly botName: string;
  readonly projectId: ProjectId;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly draft: BotScheduleDraft;
  readonly model: ModelSelection;
  readonly runtimeMode: RuntimeMode;
}): ScheduledTaskUpsertInput {
  return {
    ...(input.existing === null ? {} : { id: input.existing.id, requireExisting: true }),
    // Runs are told apart from the owner's threads by this title, so an edit keeps it.
    title: input.existing?.title ?? botScheduleTitle(input.botName, input.prompt),
    prompt: input.prompt.trim(),
    enabled: input.enabled,
    schedule: scheduleFromDraft(input.draft),
    projectId: input.projectId,
    // Each run gets its own thread, so a run never queues inside the owner's open chat.
    threadId: null,
    threadMode: "new_thread",
    // Memory writes must land in the bot's real folder, not a copy.
    workspaceStrategy: { type: "root" },
    modelSelection: input.model,
    runtimeMode: input.runtimeMode,
    interactionMode: "default",
  };
}
