import { describe, expect, it } from "vite-plus/test";

import { botChatPane, botConnection } from "./botChatPane";

const ready = {
  connection: "connected" as const,
  botFile: "read" as const,
  threadId: "main",
  isMain: true,
  threadKnown: true,
  threadListLive: true,
};

describe("botChatPane", () => {
  it("shows a known chat, also from the cache while the machine is away", () => {
    expect(botChatPane(ready)).toBe("chat");
    expect(botChatPane({ ...ready, connection: "away" })).toBe("chat");
  });

  it("offers a new chat only when the machine says there is none", () => {
    expect(botChatPane({ ...ready, threadId: null, threadKnown: false })).toBe("start");
    expect(botChatPane({ ...ready, threadKnown: false })).toBe("start");
  });

  it("says offline after a reload with the machine away", () => {
    const away = { ...ready, connection: "away" as const, threadKnown: false };
    expect(botChatPane(away)).toBe("offline");
    expect(botChatPane({ ...away, threadListLive: false })).toBe("offline");
    // bot.json could not be read either, so the chat's id is not known.
    expect(botChatPane({ ...away, botFile: "reading" as const, threadId: null })).toBe("offline");
  });

  it("does not say offline while the first connection is still being made", () => {
    for (const phase of [null, "available", "connecting"] as const)
      expect(botConnection(phase)).toBe("connecting");
    for (const phase of ["reconnecting", "offline", "error", "unsupported"] as const)
      expect(botConnection(phase)).toBe("away");
    expect(botConnection("connected")).toBe("connected");
    const starting = { ...ready, connection: "connecting" as const, threadKnown: false };
    expect(botChatPane(starting)).toBe("loading");
    expect(botChatPane({ ...starting, botFile: "reading" as const, threadId: null })).toBe(
      "loading",
    );
  });

  it("never offers a new chat over a bot.json it cannot read", () => {
    const unreadable = {
      ...ready,
      botFile: "unreadable" as const,
      threadId: null,
      threadKnown: false,
    };
    expect(botChatPane(unreadable)).toBe("unreadable");
    expect(botChatPane({ ...unreadable, connection: "away" })).toBe("offline");
    expect(botChatPane({ ...unreadable, connection: "connecting" })).toBe("loading");
  });

  it("waits for bot.json and the thread list", () => {
    const unread = { ...ready, botFile: "reading" as const, threadId: null, threadKnown: false };
    expect(botChatPane(unread)).toBe("loading");
    expect(botChatPane({ ...ready, threadKnown: false, threadListLive: false })).toBe("loading");
    expect(botChatPane({ ...ready, isMain: false, threadKnown: false })).toBe("loading");
  });
});
