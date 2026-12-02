import { describe, expect, it } from "vite-plus/test";

import { randomFaceSpec, specFromName } from "../faces/faceSpec";
import { parseBotFile, serializeBotFile, type BotFile } from "./botFile";

const bot: BotFile = {
  version: 1,
  id: "6f1c",
  name: "Leo",
  face: specFromName("Leo", "critter"),
  model: { instanceId: "claudeAgent", model: "claude-haiku-5-5" } as BotFile["model"],
  mainThreadId: "thread-1",
  template: "daily-summary",
  createdAt: "2026-12-02T09:00:00.000Z",
};

describe("bot.json", () => {
  it("reads back what it writes", () => {
    expect(parseBotFile(serializeBotFile(bot), randomFaceSpec)).toEqual(bot);
  });

  it.each([
    ["not json", "{"],
    ["an array", "[]"],
    ["no id", JSON.stringify({ ...bot, id: "" })],
    ["no name", JSON.stringify({ ...bot, name: "   " })],
  ])("is not a bot when the file is %s", (_label, text) => {
    expect(parseBotFile(text, randomFaceSpec)).toBeNull();
  });

  it("keeps a hand-edited file usable", () => {
    const parsed = parseBotFile(
      JSON.stringify({ id: "x1", name: "  Pip  ", face: { v: 9 }, model: { nope: true } }),
      randomFaceSpec,
    );
    expect(parsed).toMatchObject({
      id: "x1",
      name: "Pip",
      face: randomFaceSpec("x1"),
      model: null,
      mainThreadId: null,
      template: null,
    });
  });

  it("accepts the older provider field for the model", () => {
    const parsed = parseBotFile(
      JSON.stringify({ ...bot, model: { provider: "codex", model: "gpt-6.2-sol" } }),
      randomFaceSpec,
    );
    expect(parsed?.model).toEqual({ instanceId: "codex", model: "gpt-6.2-sol" });
  });
});
