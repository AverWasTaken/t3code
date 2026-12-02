import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  firstMessageId,
  isScheduleMessage,
  withoutBotOwnedThreads,
  type BotOwnedThreads,
} from "./botThreads";

const environmentId = EnvironmentId.make("local");
const BOT = ProjectId.make("bot-project");
const OTHER = ProjectId.make("other-project");
const RUN_TITLE = "Sunny: Write today's summary";

const thread = (id: string, title: string, projectId = BOT) => ({
  environmentId,
  id: ThreadId.make(id),
  projectId,
  title,
});

const owned = (patch: Partial<BotOwnedThreads> = {}) =>
  new Map<string, BotOwnedThreads>([
    [
      `${environmentId}:${BOT}`,
      {
        mainThreadId: "main-uuid",
        scheduleTitles: new Set([RUN_TITLE]),
        startedBySchedule: new Map(),
        ...patch,
      },
    ],
  ]);

// Id shapes copied from a real database: client, agent tool, scheduled run.
const MAIN = thread("main-uuid", "Sunny");
const BY_HAND = thread("b60cd7c4-f26f-4788-9f99-bf7bfd9c3aa5", "New thread");
const BY_BOT = thread("mcp:launch:140550196c2b0898", "Hello from Sunny");
const RUN = thread(`thread:project:${BOT}:d06a4a02-fc55-4d54`, RUN_TITLE);

describe("threads in a bot's folder", () => {
  it("lists what the owner and the bot started, with the bot project as the only project", () => {
    expect(withoutBotOwnedThreads([MAIN, BY_HAND, BY_BOT, RUN], owned())).toEqual([
      BY_HAND,
      BY_BOT,
    ]);
  });

  it.each([
    ["an owner's thread named like a schedule", thread(BY_HAND.id, RUN_TITLE)],
    ["a bot's thread named like a schedule", thread(BY_BOT.id, RUN_TITLE)],
    ["a server-made thread no schedule explains", thread(RUN.id, "Imported session")],
    ["a run the owner renamed", thread(RUN.id, "My notes")],
    [
      "a server-made thread of another project",
      thread(`thread:project:${OTHER}:x`, RUN_TITLE, OTHER),
    ],
  ])("shows %s", (_label, candidate) => {
    expect(withoutBotOwnedThreads([candidate], owned())).toEqual([candidate]);
  });

  it("trusts the server's link over the title once it is read", () => {
    const renamedRun = thread(RUN.id, "My notes");
    const linked = owned({ startedBySchedule: new Map([[RUN.id, true]]) });
    expect(withoutBotOwnedThreads([renamedRun], linked)).toEqual([]);
    const notARun = owned({ startedBySchedule: new Map([[RUN.id, false]]) });
    expect(withoutBotOwnedThreads([RUN], notARun)).toEqual([RUN]);
  });

  it("never hides an owner's or a bot's thread, whatever the link says", () => {
    const all = owned({ startedBySchedule: new Map([BY_HAND, BY_BOT].map((t) => [t.id, true])) });
    expect(withoutBotOwnedThreads([BY_HAND, BY_BOT], all)).toEqual([BY_HAND, BY_BOT]);
  });

  it.each([
    ["a schedule sent the first prompt", [[1, "scheduled-task-message:task:1:scheduled"]], true],
    [
      "a later prompt was scheduled",
      [
        [1, "m1"],
        [2, "scheduled-task-message:t:2:scheduled"],
      ],
      false,
    ],
    ["the first run is cut off", [[2, "scheduled-task-message:t:2:scheduled"]], null],
    ["there are no runs", [], null],
  ] as const)("reads the link when %s", (_label, runs, expected) => {
    const projection = {
      runs: runs.map(([ordinal, userMessageId]) => ({ ordinal, userMessageId })),
    };
    const first = firstMessageId(projection as never);
    expect(first === null ? null : isScheduleMessage(first)).toBe(expected);
  });

  it("shows everything it cannot place: bot.json unread, schedules not loaded", () => {
    const unknown = owned({ mainThreadId: null, scheduleTitles: new Set() });
    expect(withoutBotOwnedThreads([MAIN, BY_HAND, BY_BOT, RUN], unknown)).toHaveLength(4);
  });

  it("returns the same list when there are no bots", () => {
    const threads = [BY_HAND, BY_BOT];
    expect(withoutBotOwnedThreads(threads, new Map())).toBe(threads);
  });
});
