// @effect-diagnostics nodeBuiltinImport:off - makes links and odd files for a module that refuses them.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

import { oneLine, readAbout } from "./about.ts";

let folder: string;
beforeEach(() => {
  folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "peeps-about-"));
});
afterEach(() => NodeFS.rmSync(folder, { recursive: true, force: true }));

const soul = (text: string) => NodeFS.writeFileSync(NodePath.join(folder, "SOUL.md"), text);

describe("what a bot says it is for", () => {
  it("is the first paragraph after the title, on one line", async () => {
    soul("# Pip\r\n\r\nLooks after\r\nmy pull requests.\r\n\r\n## How I work\r\n");
    assert.equal(await readAbout(folder), "Looks after my pull requests.");
  });

  it("is empty without a file", async () => {
    assert.equal(await readAbout(folder), "");
    assert.equal(await readAbout(NodePath.join(folder, "gone")), "");
  });

  it("is cut and cleaned", async () => {
    soul(`${"x".repeat(5000)}\u0007\u202Eevil`);
    const about = await readAbout(folder);
    assert.equal(Array.from(about).length, 200);
    assert.equal(oneLine("a\u202Eb\u0000c\nd", 60), "a b c d");
  });

  it.skipIf(NodePath.sep === "\\")("never follows a link out of the folder", async () => {
    const secret = NodePath.join(folder, "secret");
    NodeFS.writeFileSync(secret, "the key is 123");
    const bot = NodePath.join(folder, "bot");
    NodeFS.mkdirSync(bot);
    NodeFS.symlinkSync(secret, NodePath.join(bot, "SOUL.md"));
    assert.equal(await readAbout(bot), "");
    NodeFS.rmSync(NodePath.join(bot, "SOUL.md"));
    NodeFS.linkSync(secret, NodePath.join(bot, "SOUL.md"));
    assert.equal(await readAbout(bot), "");
    NodeFS.symlinkSync(folder, NodePath.join(folder, "linked"));
    soul("hello");
    assert.equal(await readAbout(NodePath.join(folder, "linked")), "");
  });
});
