import { describe, expect, it } from "vite-plus/test";

import { BOT_DONE_WINDOW_MS, resolveBotMood, type BotMoodThread } from "./botMood";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");

function thread(
  id: string,
  updatedAt: string,
  patch: {
    readonly run?: string;
    readonly completedAt?: string;
    readonly runtime?: string;
    readonly approval?: boolean;
    readonly input?: boolean;
  } = {},
): BotMoodThread {
  return {
    id,
    title: `Thread ${id}`,
    updatedAt,
    archivedAt: null,
    latestRun:
      patch.run === undefined
        ? null
        : {
            runId: `run-${id}`,
            status: patch.run,
            requestedAt: null,
            startedAt: null,
            completedAt: patch.completedAt ?? null,
            assistantMessageId: null,
          },
    runtime:
      patch.runtime === undefined
        ? null
        : {
            status: patch.runtime,
            activeRunId: null,
            providerInstanceId: "claudeAgent",
            lastError: null,
            updatedAt,
          },
    hasPendingApprovals: patch.approval ?? false,
    hasPendingUserInput: patch.input ?? false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    blockedOnThreadWait: false,
    connectionPhase: "connected",
    remoteWorking: false,
  } as BotMoodThread;
}

const mood = (threads: readonly BotMoodThread[], connected = true) =>
  resolveBotMood({ connected, threads, nowMs: NOW }).mood;

describe("bot mood", () => {
  it("is offline when its machine is not connected, whatever the threads say", () => {
    expect(mood([thread("a", "2026-12-02T11:00:00Z", { approval: true })], false)).toBe("offline");
  });

  it("is idle with no threads", () => {
    expect(mood([])).toBe("idle");
  });

  it("needs you over everything else, and names the thread", () => {
    const result = resolveBotMood({
      connected: true,
      nowMs: NOW,
      threads: [
        thread("a", "2026-12-02T11:59:00Z", { runtime: "running" }),
        thread("b", "2026-12-02T10:00:00Z", { input: true }),
      ],
    });
    expect(result.mood).toBe("needsYou");
    expect(result.thread?.id).toBe("b");
  });

  it("works while a turn runs, and thinks while it prepares", () => {
    expect(mood([thread("a", "2026-12-02T11:00:00Z", { runtime: "running" })])).toBe("working");
    expect(mood([thread("a", "2026-12-02T11:00:00Z", { runtime: "preparing" })])).toBe("thinking");
  });

  it("is stuck only when its newest thread failed", () => {
    const failed = thread("a", "2026-12-02T11:00:00Z", { runtime: "failed", run: "failed" });
    expect(mood([failed])).toBe("stuck");
    expect(mood([failed, thread("b", "2026-12-02T11:30:00Z", { run: "completed" })])).toBe("idle");
  });

  it("shows done for a while after a run finishes", () => {
    const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
    expect(mood([thread("a", at(0), { run: "completed", completedAt: at(60_000) })])).toBe("done");
    // The clock ticks by the minute, so a run that ended seconds ago is "in the future".
    expect(mood([thread("a", at(0), { run: "completed", completedAt: at(-20_000) })])).toBe("done");
    expect(
      mood([thread("a", at(0), { run: "completed", completedAt: at(BOT_DONE_WINDOW_MS + 1) })]),
    ).toBe("idle");
  });
});
