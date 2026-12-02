import type { ScheduledTask, ThreadId } from "@t3tools/contracts";
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botTasks,
  CAREFUL_MODE,
  isReminderTask,
  isWebAddressTask,
  reminderPrompt,
  reminderUpsert,
  scheduleOfWhen,
  setByBot,
  taskState,
  usesCallerText,
  webAddressDraft,
  webAddressUpsert,
  webRunsCareful,
} from "./botTasks";

const BOT = ProjectId.make("bot-project");
const OTHER = ProjectId.make("code-project");
const MODEL = { instanceId: "claudeAgent", model: "claude" } as never;
const CHAT = "main-chat" as ThreadId;
const NOW = Date.parse("2026-12-02T12:00:00Z");

function task(id: string, patch: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: ScheduledTaskId.make(id),
    title: id,
    prompt: "do it",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "09:00" },
    projectId: BOT,
    threadId: null,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: MODEL,
    runtimeMode: "auto",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    nextRunAt: "2026-12-03T09:00:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...patch,
  } as ScheduledTask;
}

const webhook = (patch: Partial<ScheduledTask> = {}) =>
  task(`scheduled-task:peeps-web:${BOT}`, {
    schedule: { type: "webhook", signature: null },
    nextRunAt: null,
    runtimeMode: CAREFUL_MODE,
    ...patch,
  });

describe("which task belongs where", () => {
  it("keeps the schedule form on the owner's own schedule", () => {
    const schedule = task("scheduled-task:made-in-the-form");
    const reminder = task("scheduled-task:peeps-reminder:1", { createdAt: "2026-11-01" });
    const byBot = task("scheduled-task:mcp", { createdBy: "agent", createdAt: "2026-11-01" });
    const inChat = task("scheduled-task:chat", { threadId: CHAT, threadMode: "continue" });
    const web = webhook();
    const result = botTasks(
      [reminder, byBot, inChat, web, schedule],
      { projectId: BOT },
      new Set(),
    );
    expect(result.schedule).toBe(schedule);
    expect(result.webAddress).toBe(web);
    expect(new Set(result.others)).toEqual(new Set([reminder, byBot, inChat]));
  });

  it("never puts a task the bot made for itself in the form", () => {
    const byBot = task("scheduled-task:mcp", { createdBy: "agent" });
    expect(botTasks([byBot], { projectId: BOT }, new Set())).toEqual({
      schedule: null,
      webAddress: null,
      others: [byBot],
    });
  });

  it("leaves out other bots and projects, but not a task that posts into this bot's chat", () => {
    const elsewhere = task("scheduled-task:a", { projectId: OTHER });
    const intoChat = task("scheduled-task:b", { projectId: OTHER, threadId: CHAT });
    const otherBot = webhook({ projectId: OTHER });
    const result = botTasks([elsewhere, intoChat, otherBot], { projectId: BOT }, new Set([CHAT]));
    expect(result).toEqual({ schedule: null, webAddress: null, others: [intoChat] });
  });

  it("does not take another task for the web address", () => {
    const byBot = task("scheduled-task:mcp", {
      createdBy: "agent",
      schedule: { type: "webhook", signature: null },
      nextRunAt: null,
    });
    expect(isWebAddressTask(byBot)).toBe(false);
    expect(botTasks([byBot], { projectId: BOT }, new Set()).others).toEqual([byBot]);
  });

  it("lists a web task a bot turned into something else", () => {
    const turned = webhook({
      schedule: { type: "interval", everyMs: 3_600_000 },
      nextRunAt: "2026-12-03T09:00:00.000Z",
    });
    expect(botTasks([turned], { projectId: BOT }, new Set())).toEqual({
      schedule: null,
      webAddress: null,
      others: [turned],
    });
  });

  it("sorts by what runs next, with what never runs last", () => {
    const never = task("n", { nextRunAt: null, createdBy: "agent" });
    const late = task("l", { nextRunAt: "2026-12-09T09:00:00.000Z", createdBy: "agent" });
    const soon = task("s", { nextRunAt: "2026-12-03T09:00:00+02:00", createdBy: "agent" });
    expect(botTasks([never, late, soon], { projectId: BOT }, new Set()).others).toEqual([
      soon,
      late,
      never,
    ]);
  });

  it("says who made it", () => {
    expect(setByBot(task("a", { createdBy: "agent" }))).toBe(true);
    expect(setByBot(task("a"))).toBe(false);
  });
});

describe("what a row says", () => {
  it.each<[string, Partial<ScheduledTask>]>([
    ["scheduled", {}],
    ["paused", { enabled: false, nextRunAt: null }],
    ["blocked", { blockedByPolicy: "Not allowed here." }],
    ["running", { lastRunStatus: "running" }],
    ["due", { nextRunAt: "2026-12-02T11:00:00.000Z" }],
    // A one-time task stays listed until the bot's turn is over.
    [
      "sent",
      { schedule: { type: "once", runAt: "x" }, nextRunAt: null, lastRunStatus: "succeeded" },
    ],
    [
      "failed",
      { schedule: { type: "once", runAt: "x" }, nextRunAt: null, lastRunStatus: "failed" },
    ],
    ["scheduled", { lastRunStatus: "failed", lastRunError: "no provider" }],
    ["waitingForCall", { schedule: { type: "webhook", signature: null }, nextRunAt: null }],
  ])("%s", (state, patch) => {
    expect(taskState(task("a", patch), NOW)).toBe(state);
  });
});

describe("saving a reminder", () => {
  const input = {
    requestId: "r1",
    projectId: BOT,
    when: { kind: "once", at: NOW } as const,
    what: "call mom",
    remind: true,
    setOn: "2026-12-02",
    model: MODEL,
    runtimeMode: "auto" as const,
    threadId: CHAT,
  };

  it("posts into the bot's chat, once", () => {
    const saved = reminderUpsert(input);
    expect(saved).toMatchObject({
      commandId: "peeps-reminder:r1",
      title: "Reminder: call mom",
      schedule: { type: "once", runAt: "2026-12-02T12:00:00.000Z" },
      threadId: CHAT,
      threadMode: "continue",
      createdBy: "user",
    });
    expect(isReminderTask({ id: ScheduledTaskId.make(`scheduled-task:${saved.commandId}`) })).toBe(
      true,
    );
  });

  it("takes a reminder about nothing in particular", () => {
    const bare = reminderUpsert({ ...input, what: "" });
    expect(bare.title).toBe("Reminder");
    expect(bare.prompt).toContain("I didn't say what about.");
  });

  it("starts a thread when the bot has no chat", () => {
    expect(reminderUpsert({ ...input, threadId: null })).toMatchObject({
      threadId: null,
      threadMode: "new_thread",
    });
  });

  it("sends a job as it was typed and a reminder as a reminder", () => {
    expect(reminderPrompt({ what: "check my PRs", remind: false, setOn: "2026-12-02" })).toBe(
      "check my PRs",
    );
    expect(reminderPrompt({ what: "call mom", remind: true, setOn: "2026-12-02" })).toContain(
      "Reminder: call mom",
    );
  });

  it("turns what was understood into the server's schedule", () => {
    expect(scheduleOfWhen({ kind: "weekly", weekdays: [1, 2], time: "08:00" })).toEqual({
      type: "fixed_time",
      timeOfDay: "08:00",
      weekdays: [1, 2],
    });
    expect(
      scheduleOfWhen({ kind: "weekly", weekdays: [0, 1, 2, 3, 4, 5, 6], time: "08:00" }),
    ).toEqual({ type: "fixed_time", timeOfDay: "08:00" });
    expect(scheduleOfWhen({ kind: "interval", everyMs: 60_000 })).toEqual({
      type: "interval",
      everyMs: 60_000,
    });
  });
});

describe("the web address", () => {
  const draft = { job: " say hello ", callerText: false, mode: CAREFUL_MODE };
  const base = {
    existing: null,
    botName: "Sunny",
    projectId: BOT,
    draft,
    enabled: true,
    model: MODEL,
  };

  it("is Careful, one per bot, in a thread of its own, without the caller's text", () => {
    const saved = webAddressUpsert(base);
    expect(saved).toMatchObject({
      commandId: `peeps-web:${BOT}`,
      runtimeMode: "approval-required",
      threadId: null,
      threadMode: "new_thread",
      unbindThread: true,
      prompt: "say hello",
      schedule: { type: "webhook", signature: null },
    });
    expect(saved.prompt).not.toContain("{{");
  });

  it("passes the caller's text only when asked to, and reads that back", () => {
    const saved = webAddressUpsert({ ...base, draft: { ...draft, callerText: true } });
    expect(saved.prompt).toContain("{{body}}");
    const stored = webhook({ prompt: saved.prompt });
    expect(webAddressDraft(stored)).toEqual({
      job: "say hello",
      callerText: true,
      mode: CAREFUL_MODE,
    });
    expect(webAddressDraft(webhook({ prompt: "say hello" })).callerText).toBe(false);
  });

  it("notices caller text typed into the job by hand", () => {
    expect(usesCallerText({ ...draft, job: "read {{body.title}}" })).toBe(true);
    expect(usesCallerText(draft)).toBe(false);
  });

  it("keeps the signature check another screen set up", () => {
    const signature = { header: "x-sig", encoding: "hex", prefix: "" } as const;
    const existing = webhook({
      schedule: { type: "webhook", signature, maxDeliveryAgeMinutes: 5 },
    });
    const saved = webAddressUpsert({ ...base, existing });
    expect(saved).toMatchObject({
      id: existing.id,
      requireExisting: true,
      schedule: { type: "webhook", signature, maxDeliveryAgeMinutes: 5 },
    });
    expect(saved.commandId).toBeUndefined();
  });

  it("knows when it does not run Careful", () => {
    expect(webRunsCareful(webhook())).toBe(true);
    expect(webRunsCareful(webhook({ runtimeMode: "full-access" }))).toBe(false);
    // Bound to a chat, the chat's permissions count.
    expect(webRunsCareful(webhook({ threadId: CHAT, threadMode: "continue" }))).toBe(false);
    expect(webRunsCareful(webhook({ threadMode: "fresh_session" }))).toBe(false);
  });
});
