import type { ModelSelection, ProjectId, ScheduledTaskId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botScheduleTitle,
  botScheduleUpsert,
  draftFromSchedule,
  scheduleFromDraft,
  unattendedRuntimeMode,
} from "./botSchedule";

describe("bot schedules", () => {
  it("turns the picker into the server's schedule", () => {
    expect(scheduleFromDraft({ kind: "days", weekdays: [5, 1, 3, 1], time: "09:30" })).toEqual({
      type: "fixed_time",
      timeOfDay: "09:30",
      weekdays: [1, 3, 5],
    });
    // Every day and no day both mean "daily" to the server.
    expect(
      scheduleFromDraft({ kind: "days", weekdays: [0, 1, 2, 3, 4, 5, 6], time: "07:00" }),
    ).toEqual({
      type: "fixed_time",
      timeOfDay: "07:00",
    });
    expect(scheduleFromDraft({ kind: "hours", everyHours: 0 })).toEqual({
      type: "interval",
      everyMs: 3_600_000,
    });
  });

  it("reads saved schedules back into the picker", () => {
    expect(draftFromSchedule({ type: "fixed_time", timeOfDay: "09:00" })).toEqual({
      kind: "days",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      time: "09:00",
    });
    expect(draftFromSchedule({ type: "interval", everyMs: 7_200_000 })).toEqual({
      kind: "hours",
      everyHours: 2,
    });
    // Schedules the bot made for itself in minutes stay out of the simple editor.
    expect(draftFromSchedule({ type: "interval", everyMs: 90_000 })).toBeNull();
  });

  it("runs unattended in auto mode, and says so when the provider has none", () => {
    expect(unattendedRuntimeMode(undefined)).toEqual({ mode: "auto", downgraded: false });
    expect(unattendedRuntimeMode(["auto", "full-access"])).toEqual({
      mode: "auto",
      downgraded: false,
    });
    expect(unattendedRuntimeMode(["approval-required", "auto-accept-edits"])).toEqual({
      mode: "auto-accept-edits",
      downgraded: true,
    });
  });

  it("starts each run in a new thread in the bot's own folder", () => {
    const input = botScheduleUpsert({
      existing: null,
      botName: "Sunny",
      projectId: "p1" as ProjectId,
      prompt: "  Write today's summary.  ",
      enabled: true,
      draft: { kind: "days", weekdays: [1, 2, 3, 4, 5], time: "09:00" },
      model: { instanceId: "claudeAgent", model: "claude-haiku-5-5" } as ModelSelection,
      runtimeMode: "auto",
    });
    expect(input).toMatchObject({
      title: "Sunny: Write today's summary.",
      prompt: "Write today's summary.",
      threadId: null,
      threadMode: "new_thread",
      workspaceStrategy: { type: "root" },
      runtimeMode: "auto",
    });
    expect(input).not.toHaveProperty("id");
    expect(
      botScheduleUpsert({
        ...input,
        existing: { id: "s1" as ScheduledTaskId, title: "Sunny: First wording" },
        prompt: "A new wording",
        botName: "Sunny",
        draft: { kind: "hours", everyHours: 3 },
        model: input.modelSelection,
      }),
    ).toMatchObject({ id: "s1", requireExisting: true, title: "Sunny: First wording" });
  });

  it("keeps run titles short", () => {
    expect(botScheduleTitle("Leo", "x".repeat(80))).toBe(`Leo: ${"x".repeat(47)}…`);
  });
});
