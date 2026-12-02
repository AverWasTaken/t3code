import { describe, expect, it } from "vite-plus/test";

import { specFromName } from "../faces/faceSpec";
import { BOT_FILE_NAME, type BotFile } from "./botFile";
import { initialBotFiles, purposeFromSoul, soulMarkdown } from "./botFiles";
import { DAILY_SUMMARY_TEMPLATE } from "./botTemplates";

const bot: BotFile = {
  version: 1,
  id: "b1",
  name: "Sunny",
  face: specFromName("Sunny", "mochi"),
  model: null,
  mainThreadId: "t1",
  template: null,
  createdAt: "2026-12-02T09:00:00.000Z",
};

describe("a new bot's files", () => {
  it("writes bot.json last, so a half-made folder is never a bot", () => {
    const files = initialBotFiles({ bot, purpose: "Watch my PRs.", template: null });
    expect(files.at(-1)?.relativePath).toBe(BOT_FILE_NAME);
    expect(files.map((file) => file.relativePath)).toEqual([
      "SOUL.md",
      "AGENTS.md",
      "CLAUDE.md",
      "MEMORY.md",
      "bot.json",
    ]);
  });

  it("has Claude load the instructions, soul and memory", () => {
    const files = initialBotFiles({ bot, purpose: "Watch my PRs.", template: null });
    const claude = files.find((file) => file.relativePath === "CLAUDE.md")?.contents;
    expect(claude).toBe("@AGENTS.md\n@SOUL.md\n@MEMORY.md\n");
    const agents = files.find((file) => file.relativePath === "AGENTS.md")?.contents ?? "";
    // Codex reads only AGENTS.md, and Claude keeps a session across turns.
    expect(agents).toContain("Read `SOUL.md`");
    expect(agents).toContain("`MEMORY.md`");
    const memory = files.find((file) => file.relativePath === "MEMORY.md")?.contents;
    expect(memory).toBe("# Memory\n\n- 2026-12-02: I was created. What I am for: Watch my PRs.\n");
  });

  it("copies template skills for both Claude and Codex", () => {
    const paths = initialBotFiles({
      bot,
      purpose: DAILY_SUMMARY_TEMPLATE.purpose,
      template: DAILY_SUMMARY_TEMPLATE,
    }).map((file) => file.relativePath);
    expect(paths).toContain(".claude/skills/daily-summary/SKILL.md");
    expect(paths).toContain(".agents/skills/daily-summary/SKILL.md");
  });

  it("finds the purpose as the first paragraph of the soul", () => {
    expect(purposeFromSoul(soulMarkdown({ name: "Sunny", purpose: "Keep me posted." }))).toBe(
      "Keep me posted.",
    );
    expect(purposeFromSoul("# Only a title\r\n")).toBe("");
  });
});
