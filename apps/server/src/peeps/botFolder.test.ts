import { assert, describe, it } from "vite-plus/test";

// The app decides with its own copy of this rule who is shown as a bot.
import { botsRootFor, isInBotsRoot } from "../../../web/src/components/peeps/bots/botFolder.ts";
import { botFolderName } from "./botFolder.ts";

const cases: ReadonlyArray<readonly [string, string, string | null]> = [
  ["/home/a/.peeps", "/home/a/.peeps/bots/pip", "pip"],
  ["/home/a/.peeps", "/home/a/.peeps/bots/pip/", "pip"],
  ["/home/a/.peeps/", "/home/a/.peeps/bots/pip", "pip"],
  ["/home/a/.peeps", "/home/a/.peeps/bots", null],
  ["/home/a/.peeps", "/home/a/.peeps/bots/pip/deep", null],
  ["/home/a/.peeps", "/home/a/.peeps/BOTS/pip", null],
  ["/home/a/.peeps", "/home/b/.peeps/bots/pip", null],
  ["/home/a/.peeps", "/home/a/.peeps/bots/../projects/pip", null],
  ["C:\\Users\\A\\.peeps", "C:\\Users\\A\\.peeps\\bots\\pip", "pip"],
  ["C:\\Users\\A\\.peeps", "c:/users/a/.peeps/BOTS/pip", "pip"],
  ["C:\\Users\\A\\.peeps", "D:\\Users\\A\\.peeps\\bots\\pip", null],
];

describe("a bot's folder", () => {
  it("is the same for the server and the app", () => {
    for (const [home, root, name] of cases) {
      assert.equal(botFolderName(root, home), name, root);
      const separator = home.includes("\\") ? "\\" : "/";
      const projects = `${home.replace(/[\\/]$/, "")}${separator}projects`;
      assert.equal(isInBotsRoot(root, botsRootFor(projects)), name !== null, root);
    }
  });

  it("is never a copy from another machine or a hidden folder", () => {
    assert.isNull(botFolderName("/h/bots/pip@laptop", "/h"));
    assert.isNull(botFolderName("/h/bots/.git", "/h"));
    assert.isNull(botFolderName("/h/bots/..", "/h"));
  });
});
