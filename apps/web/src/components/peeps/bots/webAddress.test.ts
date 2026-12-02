import { describe, expect, it } from "vite-plus/test";

import type { BotMoodThread } from "./botMood";
import {
  callMessageId,
  callResult,
  callThreads,
  callWebAddress,
  type CallResult,
} from "./webAddress";

const NOW = Date.parse("2026-12-02T12:00:00Z");

const thread = (patch: Record<string, unknown> = {}) =>
  ({
    id: "t",
    title: "run",
    updatedAt: "2026-12-02T11:00:00.000Z",
    archivedAt: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    ...patch,
  }) as unknown as BotMoodThread;

const finished = (status: string) =>
  thread({ latestRun: { status, completedAt: "2026-12-02T11:00:00.000Z" } });

describe("how a call went", () => {
  it.each<[string, CallResult]>([
    ["dispatch_failed", "couldNotStart"],
    ["disabled", "refusedOff"],
    ["rate_limited", "refusedTooMany"],
    ["rejected_signature", "refusedSignature"],
    ["filtered", "ignored"],
    ["duplicate", "ignored"],
    ["something_new", "other"],
  ])("%s", (outcome, expected) => {
    expect(callResult({ outcome }, null, NOW)).toBe(expected);
  });

  it("follows an accepted call to the run it started", () => {
    const accepted = { outcome: "accepted" };
    expect(callResult(accepted, null, NOW)).toBe("started");
    expect(callResult(accepted, thread({ hasPendingApprovals: true }), NOW)).toBe("needsYou");
    expect(callResult(accepted, thread({ hasPendingUserInput: true }), NOW)).toBe("needsYou");
    expect(callResult(accepted, finished("completed"), NOW)).toBe("finished");
    expect(callResult(accepted, finished("interrupted"), NOW)).toBe("stopped");
    expect(callResult(accepted, finished("failed"), NOW)).toBe("failed");
  });

  it("names the run's first message the way the server does", () => {
    expect(callMessageId({ id: "delivery:1", taskId: "scheduled-task:2" } as never)).toBe(
      "scheduled-task-message:scheduled-task:2:webhook:delivery:1",
    );
  });
});

describe("which thread a call started", () => {
  const at = (second: number) => `2026-12-02T11:00:${String(second).padStart(2, "0")}.000Z`;
  const call = (id: string, second: number, outcome = "accepted") =>
    ({ id, taskId: "scheduled-task:2", receivedAt: at(second), outcome }) as never;
  const run = (id: string, second: number, title = "Sunny: web address") => ({
    id,
    title,
    createdAt: at(second),
  });
  const find = (
    calls: never[],
    unknown: ReturnType<typeof run>[],
    byStart = new Map<string, ReturnType<typeof run>>(),
  ) =>
    Object.fromEntries(
      [...callThreads({ calls, byStart, unknown, title: "Sunny: web address" })].map(
        ([id, thread]) => [id, thread.id],
      ),
    );

  it("goes by the first message when that is known", () => {
    const byStart = new Map([
      ["scheduled-task-message:scheduled-task:2:webhook:delivery:1", run("known", 1)],
    ]);
    expect(find([call("delivery:1", 1)], [run("other", 1)], byStart)).toEqual({
      "delivery:1": "known",
    });
  });

  it("falls back to the thread made right after the call, in order", () => {
    expect(
      find(
        // Newest first, as the server lists them.
        [call("b", 2), call("refused", 2, "disabled"), call("a", 1)],
        [run("second", 3), run("first", 2)],
      ),
    ).toEqual({ a: "first", b: "second" });
  });

  it("does not take a thread from before the call, long after it, or with another name", () => {
    expect(find([call("a", 30)], [run("before", 29)])).toEqual({});
    expect(find([call("a", 30)], [run("schedule", 31, "Sunny: daily")])).toEqual({});
    const late = { ...run("late", 0), createdAt: "2026-12-02T11:02:00.000Z" };
    expect(find([call("a", 30)], [late])).toEqual({});
  });
});

describe("the test call", () => {
  const answer = (status: number) =>
    callWebAddress("http://localhost/api/hooks/a/b", async () => new Response(null, { status }));

  it.each([
    [202, { kind: "started" }],
    [401, { kind: "refused", reason: "signature" }],
    [403, { kind: "refused", reason: "policy" }],
    [404, { kind: "refused", reason: "gone" }],
    [409, { kind: "refused", reason: "off" }],
    [429, { kind: "refused", reason: "busy" }],
    [500, { kind: "failed", status: 500 }],
    // A proxy page is not a started run.
    [200, { kind: "failed", status: 200 }],
  ])("%i", async (status, expected) => {
    expect(await answer(status)).toEqual(expected);
  });

  it("says when nothing answers", async () => {
    const unreachable = await callWebAddress("http://localhost/api/hooks/a/b", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(unreachable).toEqual({ kind: "unreachable" });
  });

  it("sends nothing that signs the owner in", async () => {
    let sent: RequestInit | undefined;
    await callWebAddress("http://localhost/api/hooks/a/b", async (_url, init) => {
      sent = init;
      return new Response(null, { status: 202 });
    });
    expect(sent).toMatchObject({
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
    });
    expect(Object.keys(sent?.headers ?? {})).toEqual(["content-type"]);
  });
});
