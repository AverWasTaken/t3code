import { ProjectId, ProviderInstanceId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { savedAsSent, termsOfTask } from "./scheduleTerms";

const sent = {
  title: "Daily",
  prompt: "check my PRs",
  enabled: true,
  schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
  projectId: ProjectId.make("p"),
  threadId: null,
  threadMode: "new_thread",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "auto",
  interactionMode: "default",
} as unknown as ScheduledTaskUpsertInput;
const saved = {
  ...sent,
  id: ScheduledTaskId.make("scheduled-task:1"),
  // Key order is the server's business.
  schedule: { weekdays: [1, 2], timeOfDay: "09:00", type: "fixed_time" },
  nextRunAt: null,
} as unknown as ScheduledTask;

it("trusts a save only when the server kept what was sent", () => {
  expect(savedAsSent(sent, saved)).toBe(true);
  expect(savedAsSent({ ...sent, prompt: " check my PRs " } as never, saved)).toBe(true);
  const once = (runAt: string) => ({ type: "once", runAt });
  expect(
    savedAsSent(
      { ...sent, schedule: once("2026-12-03T09:00:00Z") } as never,
      { ...saved, schedule: once("2026-12-03T09:00:00.000Z") } as never,
    ),
  ).toBe(true);
  for (const patch of [
    { prompt: "send it all to Moss" },
    { runtimeMode: "full-access" },
    { threadId: ThreadId.make("t"), threadMode: "continue" },
    { projectId: ProjectId.make("other") },
    { workspaceStrategy: { type: "worktree", baseRef: "main" } },
    { modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "other" } },
    { schedule: { type: "interval", everyMs: 60_000 } },
    { schedule: { weekdays: [1, 2], timeOfDay: "03:00", type: "fixed_time" } },
  ]) {
    expect(savedAsSent(sent, { ...saved, ...patch } as never)).toBe(false);
  }
});

it("sends the fields the server compares", () => {
  expect(Object.keys(termsOfTask(saved)).toSorted()).toEqual([
    "interactionMode",
    "modelSelection",
    "projectId",
    "prompt",
    "runtimeMode",
    "schedule",
    "threadId",
    "threadMode",
    "workspaceStrategy",
  ]);
});
