// node --test peeps/dev/engine/engine.test.ts

import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";

import { copyBots } from "./bots.ts";
import { classifyUpdate, probeUrls } from "./classify.ts";
import { BrandError, Git } from "./git.ts";
import { archiveLogs, History, lastTimeText, rotateAppLog, withoutContent } from "./history.ts";
import { anythingWorking, nextStep, serveBar, type BarState } from "./restart.ts";
import { run } from "./run.ts";
import { ago, parsePullRequests, versionList } from "./versions.ts";

const tempDir = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "peeps-dev-test-"));

function write(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    const target = NodePath.join(root, file);
    NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
    NodeFS.writeFileSync(target, text);
  }
}

describe("classify", () => {
  it("hot reloads screens, restarts for everything the server or window is built from", () => {
    NodeAssert.equal(classifyUpdate(["apps/web/src/components/Sidebar.tsx"]), "hot");
    NodeAssert.equal(classifyUpdate(["apps/web/index.html", "README.md"]), "hot");
    NodeAssert.equal(classifyUpdate(["apps/web/src/a.tsx", "apps/server/src/ws.ts"]), "restart");
    NodeAssert.equal(classifyUpdate(["packages/contracts/src/rpc.ts"]), "restart");
    NodeAssert.equal(classifyUpdate(["apps/web/vite.config.ts"]), "restart");
    NodeAssert.equal(classifyUpdate(["pnpm-lock.yaml"]), "restart");
  });

  it("does nothing for docs, tests, CI and the phone app", () => {
    NodeAssert.equal(
      classifyUpdate([
        "peeps/docs/bots.md",
        ".github/workflows/peeps-release.yml",
        "apps/mobile/app.tsx",
        "apps/server/src/ws.test.ts",
        "peeps/brand/brand.ts",
      ]),
      "none",
    );
    NodeAssert.equal(classifyUpdate([]), "none");
  });

  it("only asks vite for modules", () => {
    NodeAssert.deepEqual(
      probeUrls([
        "apps/web/src/a.tsx",
        "apps/web/src/index.css",
        "apps/web/src/a.test.tsx",
        "apps/web/src/env.d.ts",
        "apps/web/public/icon.png",
        "apps/server/src/ws.ts",
      ]),
      ["/src/a.tsx", "/src/index.css"],
    );
  });
});

describe("versions", () => {
  const pull = (ref: string, repo: string | null) => ({
    number: 7,
    title: "Thread list fix",
    head: { ref, repo: repo === null ? null : { full_name: repo } },
  });

  it("ignores pull requests from other people's copies of the repo", () => {
    const pulls = parsePullRequests(
      [pull("fix", "AverWasTaken/t3code"), pull("evil", "someone/t3code"), pull("gone", null)],
      "AverWasTaken/t3code",
    );
    NodeAssert.deepEqual(pulls, [{ number: 7, title: "Thread list fix", branch: "fix" }]);
    NodeAssert.deepEqual(parsePullRequests({ message: "rate limited" }, "x/y"), []);
  });

  it("puts latest first, then pull requests, then other branches", () => {
    const now = 100 * 3_600_000;
    const branch = (name: string, hours: number) => ({
      branch: name,
      commit: "c",
      subject: `work on ${name}`,
      date: now - hours * 3_600_000,
    });
    const list = versionList(
      "peeps",
      [branch("new", 1), branch("fix", 5)],
      [{ number: 7, title: "thread list fix", branch: "fix" }],
      now,
    );
    NodeAssert.deepEqual(
      list.map((version) => version.label),
      ["Latest (automatic)", "Try a fix: thread list fix", "Try a branch: new"],
    );
    NodeAssert.equal(list[1]?.detail, "changed 5 hours ago, pull request 7");
  });

  it("says how long ago in words", () => {
    NodeAssert.equal(ago(0, 20_000), "just now");
    NodeAssert.equal(ago(0, 60_000), "1 minute ago");
    NodeAssert.equal(ago(0, 49 * 3_600_000), "2 days ago");
  });
});

describe("copying bots", () => {
  it("copies who the bot is and nothing else, and never overwrites", async () => {
    const root = tempDir();
    write(root, {
      "real/sunny/bot.json": JSON.stringify({ id: "1", name: "Sunny", mainThreadId: "t-1" }),
      "real/sunny/SOUL.md": "soul",
      "real/sunny/MEMORY.md": "memory",
      "real/sunny/memory/topic.md": "topic",
      "real/sunny/.claude/skills/a/SKILL.md": "skill",
      "real/sunny/.claude/skills/a/.env": "KEY=1",
      "real/sunny/.claude/skills/a/server.key": "KEY",
      "real/sunny/.claude/settings.local.json": "{}",
      "real/sunny/.env": "KEY=1",
      "real/sunny/statev2.sqlite": "db",
      "real/broken/bot.json": "not json",
      "real/notabot/SOUL.md": "x",
      "real/known/bot.json": JSON.stringify({ id: "2", name: "Known" }),
      "dev/known/bot.json": "{}",
    });
    NodeFS.symlinkSync(root, NodePath.join(root, "real/sunny/memory/link"), "junction");
    write(root, { "real/unlucky/bot.json": JSON.stringify({ id: "3", name: "Unlucky" }) });
    const registered: string[] = [];
    const result = await copyBots(
      NodePath.join(root, "real"),
      NodePath.join(root, "dev"),
      async (bot) => {
        if (bot.name === "Unlucky") throw new Error("no");
        registered.push(bot.path);
      },
    );
    NodeAssert.deepEqual(registered, [NodePath.join(root, "dev/sunny")]);
    NodeAssert.deepEqual(result.failed, ["broken", "unlucky"]);
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(root, "dev/unlucky")));
    NodeAssert.deepEqual(
      result.copied.map((bot) => bot.name),
      ["Sunny"],
    );
    NodeAssert.deepEqual(result.alreadyThere, ["known"]);
    const copied = NodeFS.readdirSync(NodePath.join(root, "dev/sunny"), { recursive: true })
      .map((file) => String(file).replaceAll("\\", "/"))
      .filter((file) => NodeFS.statSync(NodePath.join(root, "dev/sunny", file)).isFile())
      .sort();
    NodeAssert.deepEqual(copied, [
      ".claude/skills/a/SKILL.md",
      "MEMORY.md",
      "SOUL.md",
      "bot.json",
      "memory/topic.md",
    ]);
    const bot = JSON.parse(NodeFS.readFileSync(NodePath.join(root, "dev/sunny/bot.json"), "utf8"));
    NodeAssert.deepEqual(bot, { id: "1", name: "Sunny", mainThreadId: null });
    NodeAssert.equal(NodeFS.readFileSync(NodePath.join(root, "dev/known/bot.json"), "utf8"), "{}");
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
});

describe("restarting for an update", () => {
  const quiet = {
    ...{ now: 1_000_000, unusedMs: 300_000, working: false, idleMs: 300_000, laterUntil: 0 },
    ...{ mayRestartItself: true, countdownEnds: undefined },
  };

  it("only counts down when nobody uses the app and nothing is running", () => {
    NodeAssert.equal(nextStep(quiet), "countdown");
    NodeAssert.equal(nextStep({ ...quiet, unusedMs: 299_999 }), "bar");
    NodeAssert.equal(nextStep({ ...quiet, working: true }), "bar");
    NodeAssert.equal(nextStep({ ...quiet, laterUntil: 1_000_001 }), "later");
    NodeAssert.equal(nextStep({ ...quiet, mayRestartItself: false }), "bar");
  });

  it("treats not knowing as in use", () => {
    NodeAssert.equal(nextStep({ ...quiet, unusedMs: undefined }), "bar");
    NodeAssert.equal(nextStep({ ...quiet, working: undefined }), "bar");
  });

  it("restarts after the countdown, and use or Later during it stops it", () => {
    const counting = { ...quiet, countdownEnds: quiet.now + 1 };
    NodeAssert.equal(nextStep(counting), "countdown");
    const over = { ...quiet, countdownEnds: quiet.now };
    NodeAssert.equal(nextStep(over), "restart");
    NodeAssert.equal(nextStep({ ...over, unusedMs: 50 }), "bar");
    NodeAssert.equal(nextStep({ ...over, working: true }), "bar");
    NodeAssert.equal(nextStep({ ...over, laterUntil: quiet.now + 1 }), "later");
  });

  it("knows from the app's database whether something is working", () => {
    const root = tempDir();
    const file = NodePath.join(root, "statev2.sqlite");
    NodeAssert.equal(anythingWorking(file), undefined, "no database");
    const database = new DatabaseSync(file);
    database.exec("PRAGMA journal_mode = WAL; CREATE TABLE other (a)");
    NodeAssert.equal(anythingWorking(file), undefined, "upstream moved the tables");
    database.exec(`
      CREATE TABLE orchestration_v2_projection_runs (status TEXT, payload_json TEXT);
      CREATE TABLE orchestration_v2_projection_provider_threads (payload_json TEXT);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES ('{}');
      INSERT INTO orchestration_v2_projection_runs VALUES
        ('completed', '{}'), ('failed', '{}'), ('queued', '{"queueHeld":true}')`);
    NodeAssert.equal(anythingWorking(file), false);
    for (const status of ["preparing", "queued", "starting", "running", "waiting", "new-one"]) {
      database.exec(`INSERT INTO orchestration_v2_projection_runs VALUES ('${status}', '{}')`);
      NodeAssert.equal(anythingWorking(file), true, status);
      database.exec(
        `DELETE FROM orchestration_v2_projection_runs WHERE status = '${status}' AND payload_json = '{}'`,
      );
    }
    NodeAssert.equal(anythingWorking(file), false);
    database.exec(`UPDATE orchestration_v2_projection_provider_threads
      SET payload_json = '{"pendingBackgroundTasks":[{}]}'`);
    NodeAssert.equal(anythingWorking(file), true, "background task");
    database.close();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("the bar's buttons need the key", async () => {
    const pressed: string[] = [];
    const state: BarState = { mode: "ready", restartAt: 0, working: false };
    const bar = await serveBar(
      () => state,
      (action) => void pressed.push(action),
    );
    NodeAssert.deepEqual(await (await fetch(`${bar.url}/state`)).json(), state);
    NodeAssert.equal((await fetch(`${bar.url}/now`)).status, 404, "a link must not press it");
    NodeAssert.equal((await fetch(`${bar.url}/later`, { method: "POST" })).status, 200);
    const wrong = new URL("/wrong/now", bar.url);
    NodeAssert.equal((await fetch(wrong, { method: "POST" })).status, 404);
    NodeAssert.deepEqual(pressed, ["later"]);
    bar.close();
  });
});

describe("history", () => {
  const closedWith = (file: string, ...args: Parameters<History["closed"]>) => {
    const history = new History(file);
    history.opened("v");
    history.closed(...args);
    // what follows a close is cleaning up, it must not change the reason
    history.closed("normal");
    return lastTimeText(new History(file).lastClose!);
  };

  it("tells a crash from a restart from a close", () => {
    const root = tempDir();
    const file = NodePath.join(root, "history.json");
    NodeAssert.equal(new History(file).lastClose, undefined);
    NodeAssert.match(closedWith(file, "normal", 0), /closed normally/);
    NodeAssert.match(closedWith(file, "update"), /restarted for an update/);
    NodeAssert.match(
      closedWith(file, "app-exited", 3221225477),
      /stopped unexpectedly .*0xC0000005.*see log/,
    );
    new History(file).opened("v");
    const lost = new History(file);
    lost.noticeLostRun(0);
    NodeAssert.match(lastTimeText(lost.lastClose!), /stopped unexpectedly, see log/);
    new History(file).opened("v");
    const off = new History(file);
    off.noticeLostRun(Date.now() + 1_000);
    NodeAssert.match(lastTimeText(off.lastClose!), /PC was turned off/);
    NodeFS.writeFileSync(file, "broken");
    NodeAssert.equal(new History(file).lastClose, undefined);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("keeps ten runs, without chat text", () => {
    const root = tempDir();
    for (let day = 1; day <= 12; day += 1) {
      write(root, { [`older/2026-01-${String(day).padStart(2, "0")}T00-00-00/engine.log`]: "x" });
    }
    write(root, {
      "engine.log": "an engine line\n",
      "app.log":
        '[00:56:05.035] INFO (#1) http.span=2ms: Sent HTTP response\n[00:56:06.000] WARN (#2): bad "my secret plan"\n  text: my secret plan\n    at run (file.ts:1:2)\nmy secret plan\n',
    });
    const target = archiveLogs(root);
    NodeAssert.ok(target);
    const kept = NodeFS.readFileSync(NodePath.join(target, "app.log"), "utf8");
    NodeAssert.equal(kept, "[00:56:06.000] WARN (#2): bad …\n    at run (file.ts:1:2)");
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(root, "engine.log")));
    const older = NodeFS.readdirSync(NodePath.join(root, "older")).toSorted();
    NodeAssert.equal(older.length, 9);
    NodeAssert.equal(older[0], "2026-01-05T00-00-00");
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("cuts a kept log to size and keeps the app logs of earlier restarts", () => {
    const root = tempDir();
    write(root, { "app.log": "    at old (a.ts:1:1)\n", "web.log": "x".repeat(2_000_000) });
    rotateAppLog(root);
    write(root, { "app.log": "    at newer (a.ts:1:1)\n" });
    rotateAppLog(root);
    NodeAssert.match(NodeFS.readFileSync(NodePath.join(root, "app-1.log"), "utf8"), /newer/);
    NodeAssert.match(NodeFS.readFileSync(NodePath.join(root, "app-2.log"), "utf8"), /old/);
    const target = archiveLogs(root);
    NodeAssert.ok(target);
    NodeAssert.equal(NodeFS.statSync(NodePath.join(target, "web.log")).size, 512 * 1024);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("drops everything that is not a log line", () => {
    NodeAssert.equal(
      withoutContent("hello\n{ text: 'hi' }\nTypeError: no `x` here"),
      "    TypeError",
    );
    NodeAssert.equal(
      withoutContent("    Error: spawn pwsh.exe ENOENT\n  ParseError: hello there"),
      "    Error ENOENT\n    ParseError",
    );
    for (const line of [
      '[00:56:06.000] WARN (#1): failed for "tell me my secret',
      "[00:56:06.000] INFO (#1): don't share \"it's a secret plan\" ok",
      "[00:56:06.000] INFO (#1): cmd { text: 'it\\'s secret stuff' }",
      "Error: a secret plan",
      "    at noon we talk about the secret",
    ]) {
      NodeAssert.doesNotMatch(withoutContent(line), /secret/, line);
    }
  });
});

describe("install.ps1", () => {
  it("downloads every launcher file", () => {
    const dev = NodePath.resolve(import.meta.dirname, "..");
    const script = NodeFS.readFileSync(NodePath.join(dev, "install.ps1"), "utf8");
    const found = [...script.matchAll(/'((?:[\w-]+\/)?[\w-]+\.(?:ps1|ts|js))'/g)].map((m) => m[1]);
    const listed = [...new Set(found)];
    const there = NodeFS.readdirSync(dev, { recursive: true })
      .map((file) => String(file).replaceAll("\\", "/"))
      .filter((file) => /\.(ps1|ts|js)$/.test(file) && !/\.test\.ts$/.test(file));
    NodeAssert.deepEqual(
      listed.filter((file) => file !== "launcher.ps1").toSorted(),
      there.filter((file) => file !== "install.ps1" && file !== "launcher.ps1").toSorted(),
    );
  });
});

const BRAND = `
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
export const EDITS = [{ file: "apps/web/src/name.ts" }];
export const COPIES = [];
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../apps/web/src/name.ts");
  const text = fs.readFileSync(file, "utf8");
  if (!text.includes("T3 Code")) { console.error("DRIFT"); process.exit(1); }
  fs.writeFileSync(file, text.replace("T3 Code", "Peeps"));
}
`;

async function fixture() {
  const root = tempDir();
  const origin = NodePath.join(root, "origin");
  write(origin, {
    "peeps/brand/brand.ts": BRAND,
    "peeps/assets/peeps.ico": "peeps icon",
    "assets/dev/blueprint-windows.ico": "t3 icon",
    "apps/web/index.html": "<html>\n  <head>\n  </head>\n</html>\n",
    "apps/web/src/name.ts": 'export const name = "T3 Code";\n',
    "apps/web/src/a.ts": "export const a = 1;\n",
    "pnpm-lock.yaml": "one\n",
    "package.json": "{}\n",
    ".repos/big.txt": "reference\n",
  });
  const originGit = (...args: string[]) =>
    run(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args],
      { cwd: origin, env: process.env },
    );
  await originGit("init", "-q", "-b", "peeps");
  await originGit("config", "uploadpack.allowFilter", "true");
  await originGit("add", "-A");
  await originGit("commit", "-q", "-m", "first");
  NodeFS.mkdirSync(NodePath.join(root, "temp"));
  const git = new Git({
    git: "git",
    node: process.execPath,
    repoUrl: `file://${origin.replaceAll("\\", "/").replace(/^([A-Z]:)/, "/$1")}`,
    appDir: NodePath.join(root, "app"),
    tempDir: NodePath.join(root, "temp"),
    badgeScript: "// badge\n",
    env: process.env,
  });
  await git.clone("peeps");
  const tip = async (branch = "peeps") => {
    const commit = await git.remoteCommit(branch);
    NodeAssert.ok(commit);
    return commit;
  };
  const commit = async (files: Record<string, string>, message: string) => {
    write(origin, files);
    await originGit("add", "-A");
    await originGit("commit", "-q", "-m", message);
    await git.fetch();
    return tip();
  };
  const inApp = (file: string) => NodeFS.readFileSync(NodePath.join(root, "app", file), "utf8");
  return { root, origin, originGit, git, tip, commit, inApp };
}

describe("git", { timeout: 120_000 }, () => {
  it("checks out a branded, clean, sparse app folder and follows new commits", async () => {
    const { root, git, tip, commit, inApp } = await fixture();
    const first = await git.buildCommit(await tip());
    NodeAssert.equal(await git.buildCommit(await tip()), first, "same input, same build commit");
    await git.checkout(first);
    NodeAssert.equal(inApp("apps/web/src/name.ts"), 'export const name = "Peeps";\n');
    NodeAssert.equal(inApp("assets/dev/blueprint-windows.ico"), "peeps icon");
    NodeAssert.match(inApp("apps/web/index.html"), /peeps-dev\/badge\.js/);
    NodeAssert.equal(inApp("apps/web/public/peeps-dev/badge.js"), "// badge\n");
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(root, "app/.repos")));
    NodeAssert.equal(await git.localChanges(), undefined);
    NodeAssert.equal(await git.sourceOf(first), await tip());
    // the launcher writes this on every move. it must not count as someone's edit
    write(root, { "app/apps/web/public/peeps-dev/version.json": "{}" });
    NodeAssert.equal(await git.localChanges(), undefined);

    const firstKey = await git.dependencyKey(first);
    const next = await git.buildCommit(await commit({ "apps/web/src/a.ts": "a2\n" }, "second"));
    NodeAssert.deepEqual(await git.changedFiles(first, next), ["apps/web/src/a.ts"]);
    NodeAssert.equal(await git.dependencyKey(next), firstKey);
    await git.checkout(next);
    NodeAssert.equal(inApp("apps/web/src/a.ts"), "a2\n");
    const deps = await git.buildCommit(await commit({ "pnpm-lock.yaml": "two\n" }, "third"));
    NodeAssert.notEqual(await git.dependencyKey(deps), firstKey);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("notices edits and own commits, and a checkout never overwrites an edit", async () => {
    const { root, git, tip, commit, inApp } = await fixture();
    await git.checkout(await git.buildCommit(await tip()));
    write(root, { "app/apps/web/src/a.ts": "mine\n" });
    NodeAssert.match((await git.localChanges()) ?? "", /a\.ts/);
    const next = await git.buildCommit(await commit({ "apps/web/src/a.ts": "theirs\n" }, "second"));
    await NodeAssert.rejects(git.checkout(next));
    // the refused checkout left its marker. a restart must not force it through either
    await git.finishInterruptedCheckout();
    NodeAssert.equal(inApp("apps/web/src/a.ts"), "mine\n");
    await git.run(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "my work"]);
    NodeAssert.equal(await git.localChanges(), "own commits");
    const mine = await git.head();
    await git.finishInterruptedCheckout();
    NodeAssert.equal(await git.head(), mine, "a leftover marker never drops someone's commit");
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("finishes a checkout that was cut off half way", async () => {
    const { root, git, tip, commit, inApp } = await fixture();
    const first = await git.buildCommit(await tip());
    await git.checkout(first);
    const next = await git.buildCommit(
      await commit({ "apps/web/src/a.ts": "new\n", "apps/web/src/b.ts": "b\n" }, "second"),
    );
    // what a kill leaves: some files written, the index and HEAD still on the old version
    write(root, {
      "app/apps/web/src/a.ts": "new\n",
      "app/apps/web/src/b.ts": "b\n",
      "app/.git/peeps-dev-moving": `${first} ${next}`,
      "app/.git/index.lock": "",
    });
    await git.finishInterruptedCheckout();
    NodeAssert.equal(await git.head(), next);
    NodeAssert.equal(await git.localChanges(), undefined);
    NodeAssert.equal(inApp("apps/web/src/b.ts"), "b\n");
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("reports a version the brand does not fit, and leaves the folder alone", async () => {
    const { root, git, tip, commit, inApp } = await fixture();
    await git.checkout(await git.buildCommit(await tip()));
    const bad = await commit({ "apps/web/src/name.ts": "renamed\n" }, "upstream moved");
    await NodeAssert.rejects(git.buildCommit(bad), BrandError);
    NodeAssert.match(inApp("apps/web/src/name.ts"), /Peeps/);
    NodeAssert.equal(await git.localChanges(), undefined);
    NodeAssert.deepEqual(NodeFS.readdirSync(NodePath.join(root, "temp")), []);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("lists branches with Peeps in them that are not in latest", async () => {
    const { root, origin, originGit, git } = await fixture();
    await originGit("switch", "-qc", "fix/thread-list");
    write(origin, { "apps/web/src/a.ts": "fixed\n" });
    await originGit("commit", "-qam", "fix it");
    await originGit("switch", "-q", "--orphan", "plain-t3");
    write(origin, { "readme.txt": "no peeps here" });
    await originGit("add", "-A");
    await originGit("commit", "-qm", "old fork");
    await originGit("branch", "already-merged", "peeps");
    await git.fetch();
    const branches = await git.tryableBranches("peeps");
    NodeAssert.deepEqual(
      branches.map((branch) => [branch.branch, branch.subject]),
      [["fix/thread-list", "fix it"]],
    );
    NodeAssert.equal(await git.remoteCommit("thread-list"), undefined);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
});
