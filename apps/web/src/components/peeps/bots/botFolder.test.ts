import { describe, expect, it } from "vite-plus/test";

import {
  botsRootFor,
  folderNameOf,
  isInBotsRoot,
  joinMachinePath,
  looksLikeBotFolder,
  slugifyBotName,
  uniqueBotSlug,
} from "./botFolder";

describe("bot folders", () => {
  it.each([
    ["/home/a/.peeps/projects", "/home/a/.peeps/bots"],
    ["/home/a/.peeps/projects/", "/home/a/.peeps/bots"],
    ["C:\\Users\\J\\.peeps\\projects", "C:\\Users\\J\\.peeps\\bots"],
    ["C:\\Users\\J\\.peeps\\projects\\", "C:\\Users\\J\\.peeps\\bots"],
    ["/projects", null],
    ["", null],
    [undefined, null],
  ])("puts the bots folder next to %s", (projectsRoot, expected) => {
    expect(botsRootFor(projectsRoot)).toBe(expected);
  });

  it("joins with the machine's own separator", () => {
    expect(joinMachinePath("C:\\Users\\J\\.peeps\\bots", "leo")).toBe(
      "C:\\Users\\J\\.peeps\\bots\\leo",
    );
    expect(joinMachinePath("/home/a/.peeps/bots/", "leo")).toBe("/home/a/.peeps/bots/leo");
  });

  it("knows which projects are bots", () => {
    expect(isInBotsRoot("/home/a/.peeps/bots/leo", "/home/a/.peeps/bots")).toBe(true);
    expect(isInBotsRoot("/home/a/.peeps/bots/leo/", "/home/a/.peeps/bots")).toBe(true);
    expect(isInBotsRoot("/home/a/.peeps/bots", "/home/a/.peeps/bots")).toBe(false);
    expect(isInBotsRoot("/home/a/.peeps/bots/leo/src", "/home/a/.peeps/bots")).toBe(false);
    expect(isInBotsRoot("/home/a/code/leo", "/home/a/.peeps/bots")).toBe(false);
    expect(isInBotsRoot("/home/a/.peeps/BOTS/leo", "/home/a/.peeps/bots")).toBe(false);
    expect(isInBotsRoot("c:\\users\\j\\.peeps\\bots\\leo", "C:\\Users\\J\\.peeps\\bots")).toBe(
      true,
    );
    expect(isInBotsRoot("C:/Users/J/.peeps/bots/leo", "C:\\Users\\J\\.peeps\\bots")).toBe(true);
    expect(isInBotsRoot("/home/a/.peeps/bots/leo", null)).toBe(false);
  });

  it.each([
    ["Leo", "leo"],
    ["  Daily Summary!  ", "daily-summary"],
    ["Zoë the Bot", "zoe-the-bot"],
    ["🤖", "bot"],
    ["a".repeat(60), "a".repeat(40)],
  ])("slugs %s", (name, slug) => {
    expect(slugifyBotName(name)).toBe(slug);
  });

  it.each([
    ["/home/a/.peeps/bots/leo", true],
    ["C:\\Users\\J\\.peeps\\bots\\leo", true],
    ["/home/a/.peeps/bots", false],
    ["/home/a/code/bots/leo", false],
    ["/home/a/.peeps/projects/leo", false],
  ])("guesses whether %s is a bot's folder", (path, expected) => {
    expect(looksLikeBotFolder(path)).toBe(expected);
  });

  it("never reuses a taken folder name", () => {
    expect(uniqueBotSlug("Leo", new Set())).toBe("leo");
    expect(uniqueBotSlug("Leo", new Set(["LEO", "leo-2"]))).toBe("leo-3");
  });

  it("reads the last path part on either platform", () => {
    expect(folderNameOf("/home/a/.peeps/bots/leo/")).toBe("leo");
    expect(folderNameOf("C:\\x\\bots\\sunny")).toBe("sunny");
  });
});
