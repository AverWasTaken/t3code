import { expect, it } from "vite-plus/test";

import { recallBotFile, rememberBotFile } from "./botFileMemory";

it("remembers the last text of each bot", () => {
  localStorage.clear();
  expect(recallBotFile("local:a")).toBeNull();
  rememberBotFile("local:a", "one");
  rememberBotFile("local:a", "two");
  rememberBotFile("local:b", "other");
  expect(recallBotFile("local:a")).toBe("two");
  expect(recallBotFile("local:b")).toBe("other");
  localStorage.clear();
});

it("starts over from storage that makes no sense", () => {
  for (const junk of ["{ broken", "null", '{"local:a":3}']) {
    localStorage.setItem("peeps:bot-files:v1", junk);
    expect(recallBotFile("local:a")).toBeNull();
    rememberBotFile("local:a", "one");
    expect(recallBotFile("local:a")).toBe("one");
  }
  localStorage.clear();
});
