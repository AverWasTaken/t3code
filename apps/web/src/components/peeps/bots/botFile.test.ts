import { describe, expect, it } from "vite-plus/test";

import { parseBotFile, serializeBotFile, type BotFile } from "./botFile";

const bot: BotFile = {
  version: 1,
  id: "6f1c",
  name: "Leo",
  model: { instanceId: "claudeAgent", model: "claude-haiku-5-5" } as BotFile["model"],
  mainThreadId: "thread-1",
  template: "daily-summary",
  createdAt: "2026-12-02T09:00:00.000Z",
};

describe("bot.json", () => {
  it("reads back what it writes", () => {
    expect(parseBotFile(serializeBotFile(bot))).toEqual(bot);
  });

  it.each([
    ["not json", "{"],
    ["an array", "[]"],
    ["no id", JSON.stringify({ ...bot, id: "" })],
    ["no name", JSON.stringify({ ...bot, name: "   " })],
  ])("is not a bot when the file is %s", (_label, text) => {
    expect(parseBotFile(text)).toBeNull();
  });

  it("keeps a hand-edited file usable", () => {
    const parsed = parseBotFile(
      JSON.stringify({ id: "x1", name: "  Pip  ", face: { v: 9 }, model: { nope: true } }),
    );
    expect(parsed).toMatchObject({
      id: "x1",
      name: "Pip",
      model: null,
      mainThreadId: null,
      template: null,
    });
  });

  it("loads a bot made with a face, and drops the face when saved again", () => {
    const old = JSON.stringify({ ...bot, face: { v: 2, seed: 7, dir: "mochi", hue: 20 } });
    const parsed = parseBotFile(old);
    expect(parsed).toEqual(bot);
    expect(JSON.parse(serializeBotFile(parsed!))).not.toHaveProperty("face");
  });

  it("accepts the older provider field for the model", () => {
    const parsed = parseBotFile(
      JSON.stringify({ ...bot, model: { provider: "codex", model: "gpt-6.2-sol" } }),
    );
    expect(parsed?.model).toEqual({ instanceId: "codex", model: "gpt-6.2-sol" });
  });
});
