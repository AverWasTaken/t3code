import type { ScheduledTask } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { schedulesAbove, withMode } from "./lowerSchedule";

const task = (patch: object) =>
  ({
    id: "t",
    title: "Daily",
    prompt: "p",
    enabled: true,
    schedule: { type: "interval", everyMs: 60_000 },
    projectId: "bot",
    threadId: null,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "m" },
    runtimeMode: "auto",
    interactionMode: "default",
    ...patch,
  }) as unknown as ScheduledTask;

it("finds the bot's own schedules that run above the highest", () => {
  const tasks = [
    task({ id: "auto" }),
    task({ id: "full", runtimeMode: "full-access" }),
    task({ id: "asks", runtimeMode: "approval-required" }),
    task({ id: "chat", threadId: "main", threadMode: "continue", runtimeMode: "full-access" }),
    task({ id: "chat-to-come", threadMode: "continue", runtimeMode: "full-access" }),
    task({ id: "other", projectId: "other", runtimeMode: "full-access" }),
    task({ id: "new", runtimeMode: "something-new" }),
  ];
  const above = (mode: Parameters<typeof schedulesAbove>[2]) =>
    schedulesAbove(tasks, "bot", mode).map((entry) => entry.id as string);
  expect(above("approval-required")).toEqual(["auto", "full", "chat-to-come", "new"]);
  expect(above("auto")).toEqual(["full", "chat-to-come", "new"]);
  expect(above("full-access")).toEqual(["new"]);
});

it("changes the mode and nothing else", () => {
  const before = task({ id: "full", enabled: false, runtimeMode: "full-access" });
  expect(withMode(before, "auto")).toEqual({
    id: "full",
    requireExisting: true,
    title: "Daily",
    prompt: "p",
    enabled: false,
    schedule: { type: "interval", everyMs: 60_000 },
    projectId: "bot",
    threadId: null,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "m" },
    runtimeMode: "auto",
    interactionMode: "default",
  });
  const web = task({
    schedule: { type: "webhook", signature: { header: "x" }, filters: ["kept by T3"] },
  });
  expect(withMode(web, "auto").schedule).toEqual({
    type: "webhook",
    signature: { header: "x" },
    maxDeliveryAgeMinutes: null,
  });
});
