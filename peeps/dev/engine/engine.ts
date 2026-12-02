// Peeps Dev's engine: sets the folder up, runs the app, keeps it on the newest commit.
//
//   node engine.ts --root <folder>
//
// the launcher window (launcher.ps1) starts it, sends commands as JSON lines on stdin and shows
// what state/status.json says. when stdin closes the launcher is gone, so everything stops.

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeUtil from "node:util";

import { App, VersionError } from "./app.ts";
import { copyBots } from "./bots.ts";
import { classifyUpdate } from "./classify.ts";
import { VERSION_FILE } from "./devBrand.ts";
import { BrandError, Git } from "./git.ts";
import { CommandError, killActive, run, sleep, type Env } from "./run.ts";
import { ago, fetchPullRequests, versionList, type Version } from "./versions.ts";

const { values } = NodeUtil.parseArgs({ options: { root: { type: "string" } } });
if (!values.root) throw new Error("--root <folder> is required");

const ROOT = NodePath.resolve(values.root);
const REPOSITORY = process.env.PEEPS_DEV_REPOSITORY || "AverWasTaken/t3code";
const REPO_URL = process.env.PEEPS_DEV_REPO_URL || `https://github.com/${REPOSITORY}.git`;
const BASE_BRANCH = process.env.PEEPS_DEV_BRANCH || "peeps";
const CHECK_EVERY_MS = Number(process.env.PEEPS_DEV_CHECK_MS) || 40_000;
const HOME_DIR = process.env.PEEPS_DEV_HOME || NodePath.join(NodeOS.homedir(), ".peeps-dev");
const REAL_HOME = process.env.PEEPS_DEV_REAL_HOME || NodePath.join(NodeOS.homedir(), ".peeps");
const HOME_MARKER = ".created-by-peeps-dev";

const at = (...parts: string[]) => NodePath.join(ROOT, ...parts);
const APP_DIR = at("app");
const LAUNCHER_DIR = at("launcher");
const STATUS_FILE = at("state/status.json");
const SETTINGS_FILE = at("state/settings.json");
const LOG_FILE = at("logs/engine.log");
for (const dir of ["state", "logs", "cache", "temp", "tools"]) {
  NodeFS.mkdirSync(at(dir), { recursive: true });
}

function log(text: string) {
  NodeFS.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${text}\n`);
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(NodeFS.readFileSync(file, "utf8").replace(/^﻿/, "")) };
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown) {
  const next = `${file}.next`;
  NodeFS.writeFileSync(next, `${JSON.stringify(value, null, 2)}\n`);
  for (let tries = 0; ; tries += 1) {
    try {
      NodeFS.renameSync(next, file);
      return;
    } catch (cause) {
      // windows refuses while the launcher window is reading the file. it is done in a moment
      if (tries >= 20) throw cause;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

// ---- what the launcher window shows

type Phase = "setup" | "starting" | "running" | "updating" | "stopped" | "failed" | "closed";

const status = {
  phase: "setup" as Phase,
  headline: "Starting up",
  step: 0,
  steps: 0,
  branch: BASE_BRANCH,
  latest: true,
  title: "",
  label: "",
  commit: "",
  subject: "",
  changed: "",
  notice: "",
  noticeLevel: "info" as "info" | "problem",
  noticeId: 0,
  popup: false,
  versions: null as Version[] | null,
  versionsId: 0,
  windowPid: 0,
  canCopyBots: false,
  updatedAt: 0,
};

function show(change: Partial<typeof status>) {
  Object.assign(status, change, { updatedAt: Date.now() });
  writeJson(STATUS_FILE, status);
}

function notice(text: string, level: "info" | "problem" = "info", popup = false) {
  log(`notice (${level}): ${text}`);
  show({ notice: text, noticeLevel: level, noticeId: status.noticeId + 1, popup });
}

function phase(next: Phase, headline: string, step = 0, steps = 0) {
  log(`${next}: ${headline}`);
  show({ phase: next, headline, step, steps });
}

// ---- settings and tools

const settings = readJson(SETTINGS_FILE, {
  branch: BASE_BRANCH,
  /** the pull request title of the fix being tried, for the launcher window */
  title: "",
  /** which dependency set is installed, "" while an install is under way */
  installed: "",
  /** branch commits that did not work, so they are not tried again every 40 seconds */
  bad: [] as string[],
});
const saveSettings = () => writeJson(SETTINGS_FILE, settings);

interface Tools {
  node: string;
  git: string;
}
let tools = readJson<Tools>(at("state/tools.json"), { node: process.execPath, git: "git" });
// tools.json names the node of the version that is checked out. it is not always the one running us
let node = NodeFS.existsSync(tools.node) ? tools.node : process.execPath;

const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";

function baseEnv(): Env {
  const env: Env = { ...process.env };
  for (const key of Object.keys(env)) {
    // settings of another T3 Code or Peeps must not steer this one
    if (/^(T3CODE_|T3_|VITE_|PEEPS_|GITHUB_REPOSITORY$|ELECTRON_RUN_AS_NODE$)/i.test(key)) {
      delete env[key];
    }
    if (/^(NODE_OPTIONS|NODE_ENV|INIT_CWD|npm_.*|pnpm_.*)$/i.test(key)) delete env[key];
  }
  return env;
}

function toolEnv(): Env {
  const env = baseEnv();
  env[pathKey] = [
    NodePath.dirname(node),
    at("app/node_modules/.bin"),
    ...(NodePath.isAbsolute(tools.git) ? [NodePath.dirname(tools.git)] : []),
    env[pathKey] ?? "",
  ].join(NodePath.delimiter);
  // downloads stay inside the Peeps Dev folder
  return {
    ...env,
    npm_config_cache: at("cache/npm"),
    electron_config_cache: at("cache/electron"),
    VP_HOME: at("cache/vp"),
    npm_config_update_notifier: "false",
  };
}

const git = new Git({
  git: tools.git,
  node: process.execPath,
  repoUrl: REPO_URL,
  appDir: APP_DIR,
  tempDir: at("temp"),
  badgeScript: NodeFS.readFileSync(NodePath.join(LAUNCHER_DIR, "web/badge.js"), "utf8"),
  env: baseEnv(),
});

const app = new App({
  appDir: APP_DIR,
  logDir: at("logs"),
  homeDir: HOME_DIR,
  node: () => node,
  toolEnv,
  userEnv: baseEnv(),
  onExit: (code) => enqueue(() => windowClosed(code)),
  onStep: (step) => {
    if (status.phase === "setup") {
      if (step === "build") phase("setup", "Putting the app together", 4, 5);
      else phase("setup", "Opening Peeps Dev", 5, 5);
    } else if (status.phase === "starting") {
      show({ headline: step === "build" ? "Putting the app together" : "Opening Peeps Dev" });
    }
  },
});

// ---- installing what a version needs

async function ensureNode(commit: string) {
  const manifest = JSON.parse(await git.readFile(commit, "package.json")) as {
    engines?: { node?: string };
    packageManager?: string;
  };
  const wanted = manifest.engines?.node ?? "";
  if (/^\d+\.\d+\.\d+$/.test(wanted) && !node.includes(`node-v${wanted}-`)) {
    if (process.platform === "win32") {
      // downloads from nodejs.org and checks the published SHA-256
      const script = NodePath.join(LAUNCHER_DIR, "get-tools.ps1");
      await run(
        "powershell.exe",
        [
          ...["-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", script],
          ...["-Root", ROOT, "-NodeVersion", wanted],
        ],
        { cwd: ROOT, env: baseEnv(), logFile: LOG_FILE, timeoutMs: 600_000, label: "getting Node" },
      );
      tools = readJson(at("state/tools.json"), tools);
      node = tools.node;
    }
  }
  return /^pnpm@(\d+\.\d+\.\d+)/.exec(manifest.packageManager ?? "")?.[1];
}

async function ensurePnpm(version: string): Promise<string> {
  const dir = at(`tools/pnpm-${version}`);
  const entry = NodePath.join(dir, "node_modules/pnpm/bin/pnpm.mjs");
  if (NodeFS.existsSync(entry)) return entry;
  NodeFS.rmSync(dir, { recursive: true, force: true });
  const partial = `${dir}.partial`;
  NodeFS.rmSync(partial, { recursive: true, force: true });
  NodeFS.mkdirSync(partial, { recursive: true });
  const npm = NodePath.join(NodePath.dirname(node), "node_modules/npm/bin/npm-cli.js");
  // npm checks the package against the registry's published hash
  await run(
    node,
    [
      ...[npm, "install", "--prefix", partial, `pnpm@${version}`],
      ...["--ignore-scripts", "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org/"],
    ],
    { cwd: partial, env: toolEnv(), logFile: LOG_FILE, timeoutMs: 300_000, label: "getting pnpm" },
  );
  NodeFS.renameSync(partial, dir);
  return entry;
}

/** Installs what the checked out commit needs. `key` says which set that is. */
async function install(commit: string, key: string) {
  const pnpmVersion = await ensureNode(commit);
  if (!pnpmVersion) throw new Error("this version does not say which pnpm it needs");
  const pnpm = await ensurePnpm(pnpmVersion);
  settings.installed = "";
  saveSettings();
  const filters = [".", "@t3tools/desktop...", "@t3tools/web...", "t3...", "@t3tools/scripts..."];
  const logFile = at("logs/install.log");
  NodeFS.writeFileSync(logFile, "");
  await run(
    node,
    [
      ...[pnpm, "install", "--frozen-lockfile", "--store-dir", at("cache/pnpm-store")],
      "--config.confirmModulesPurge=false",
      ...filters.flatMap((filter) => ["--filter", filter]),
    ],
    {
      cwd: APP_DIR,
      env: { ...toolEnv(), CI: "1" },
      logFile,
      timeoutMs: 1_800_000,
      label: "installing the parts",
    },
  );
  await run(node, [at("app/apps/desktop/scripts/ensure-electron-runtime.mjs")], {
    cwd: at("app/apps/desktop"),
    env: toolEnv(),
    logFile,
    timeoutMs: 900_000,
    label: "getting the app window",
  });
  settings.installed = key;
  saveSettings();
}

const installKey = async (commit: string) =>
  `${await git.dependencyKey(commit)}/${process.platform}-${process.arch}`;

const isInstalled = (key: string) =>
  settings.installed === key && NodeFS.existsSync(app.electronPath());

// ---- which version is on screen

/** The label in the window title, the badge and the launcher. */
async function showVersion(build: string) {
  const source = (await git.sourceOf(build)) ?? build;
  const { subject, date } = await git.describe(source);
  const short = source.slice(0, 10);
  const label = `Peeps Dev · ${settings.branch} ${short}`;
  const file = NodePath.join(APP_DIR, VERSION_FILE);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  writeJson(file, { label, branch: settings.branch, commit: source });
  show({
    ...{ branch: settings.branch, latest: settings.branch === BASE_BRANCH, title: settings.title },
    ...{ label, commit: short, subject, changed: ago(date) },
  });
}

function plainProblem(cause: unknown): string {
  if (cause instanceof BrandError) return "its Peeps name and icon could not be applied";
  if (cause instanceof CommandError) return cause.message.split(" failed:")[0] + " did not work";
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Moves the app folder to a branch commit and makes the running app follow. Anything that goes
 * wrong puts the version that worked back. Returns true when the app is on the new version.
 */
async function moveTo(source: string, options: { asked: boolean }): Promise<boolean> {
  const changes = await git.localChanges();
  if (changes !== undefined) {
    log(`local changes:\n${changes}`);
    notice(
      "Files in the Peeps Dev folder were changed by hand, so updates are paused. Nothing was overwritten.",
      "problem",
    );
    return false;
  }
  const before = await git.head();
  if (before === undefined) throw new Error("there is no working version yet");
  let build: string;
  try {
    build = await git.buildCommit(source);
  } catch (cause) {
    log(`could not prepare ${source}: ${String(cause)}`);
    if (quitting) return false;
    return rejected(source, cause, options.asked);
  }
  if (build === before && app.running) {
    await showVersion(build);
    return true;
  }
  const files = await git.changedFiles(before, build);
  const key = await installKey(build);
  const needsInstall = !isInstalled(key);
  const kind = needsInstall ? "restart" : classifyUpdate(files);
  log(`move ${before.slice(0, 10)} -> ${build.slice(0, 10)} (${kind}, ${files.length} files)`);

  if (kind !== "restart" && app.running) {
    await git.checkout(build);
    await showVersion(build);
    await sleep(1_000);
    const broken = kind === "hot" ? await app.brokenFiles(files) : [];
    if (quitting) return false;
    if (broken.length > 0) {
      await git.checkout(before);
      await showVersion(before);
      return rejected(
        source,
        new VersionError(`these files do not compile: ${broken.join(", ")}`),
        options.asked,
      );
    }
    return true;
  }

  const wasRunning = app.running;
  if (wasRunning) {
    if (!options.asked) {
      notice("A new version is ready. Peeps Dev restarts in 10 seconds.", "info", true);
      await sleep(10_000);
      if (quitting || !app.running) return false;
    }
    phase("updating", "Restarting with the new version");
    await app.stop();
  }
  try {
    await git.checkout(build);
    await showVersion(build);
    if (needsInstall) {
      phase("updating", "Installing new parts");
      await install(build, key);
    }
    phase("starting", "Opening Peeps Dev");
    await app.start(build, files);
    phase("running", "Running");
    return true;
  } catch (cause) {
    log(`new version failed: ${cause instanceof Error ? cause.stack : String(cause)}`);
    if (quitting) return false;
    phase("updating", "That version did not work. Going back to the one before");
    await app.stop();
    if ((await git.localChanges()) === undefined) await git.checkout(before);
    const oldKey = await installKey(before);
    if (!isInstalled(oldKey)) await install(before, oldKey);
    // first, so a version that also keeps the old one from opening is not tried again and again
    rejected(source, cause, options.asked);
    await startApp(before);
    return false;
  }
}

/** Not a broken version but a bad moment (no network, a busy PC): wait this long, then try again. */
const RETRY_AFTER_MS = 10 * 60_000;
const retryAt = new Map<string, number>();

function rejected(source: string, cause: unknown, asked: boolean): boolean {
  const broken = cause instanceof VersionError || cause instanceof BrandError;
  const what = asked ? "That version" : "The newest update";
  const why = plainProblem(cause);
  if (broken) {
    settings.bad = [...settings.bad.filter((commit) => commit !== source), source].slice(-50);
    saveSettings();
    notice(
      `${what} does not work (${why}). You are still on the last version that did.`,
      "problem",
      true,
    );
  } else {
    retryAt.set(source, Date.now() + RETRY_AFTER_MS);
    const again = asked ? "Try it again in a moment." : "It tries again in 10 minutes.";
    notice(
      `${what} could not be loaded right now (${why}). You are still on the last version. ${again}`,
      "problem",
    );
  }
  return false;
}

async function startApp(build: string) {
  await showVersion(build);
  phase("starting", "Opening Peeps Dev");
  await app.start(build);
  phase("running", "Running");
}

// ---- keeping up with the branch

let offline = false;
let pausedFor: string | undefined;

async function checkForUpdates() {
  try {
    await git.fetch();
    if (offline) notice("Back online.");
    offline = false;
  } catch (cause) {
    log(`fetch: ${plainProblem(cause)}`);
    if (!offline) notice("Can't reach GitHub right now. Peeps Dev keeps running and tries again.");
    offline = true;
    return;
  }
  const target = await git.remoteCommit(settings.branch);
  if (target === undefined) {
    if (pausedFor !== settings.branch) {
      pausedFor = settings.branch;
      notice(
        `"${settings.branch}" is no longer available, probably because it was added to Latest. Press "Back to latest" when you are done here.`,
      );
    }
    return;
  }
  pausedFor = undefined;
  const head = await git.head();
  const current = head && (await git.sourceOf(head));
  if (target === current) {
    await saveLauncher();
    return;
  }
  if (settings.bad.includes(target) || (retryAt.get(target) ?? 0) > Date.now()) return;
  // someone who edits the folder gets one clear message, not one every 40 seconds
  const changes = await git.localChanges();
  if (changes !== undefined && lastChanges === changes) return;
  lastChanges = changes;
  if (await moveTo(target, { asked: false })) {
    const { subject } = await git.describe(target);
    notice(`Updated: ${subject}`, "info", false);
  }
  await saveLauncher();
}
let lastChanges: string | undefined;

/** The launcher updates itself from `peeps`, never from a version being tried. Used at next start. */
async function saveLauncher() {
  const ref = `refs/remotes/origin/${BASE_BRANCH}`;
  try {
    const tree = await git.out(["rev-parse", "-q", "--verify", `${ref}:peeps/dev`]);
    const marker = at("state/launcher-tree");
    if (NodeFS.existsSync(marker) && NodeFS.readFileSync(marker, "utf8") === tree) return;
    const listed = await git.out(["ls-tree", "-r", "-z", "--name-only", `${ref}:peeps/dev`]);
    const files = listed.split("\0").filter((file) => file !== "" && !file.endsWith(".test.ts"));
    const contents = new Map<string, string>();
    for (const file of files) contents.set(file, await git.readFile(ref, `peeps/dev/${file}`));
    if (!contents.has("launcher.ps1") || !contents.has("engine/engine.ts")) return;
    for (const [file, text] of contents) {
      const target = NodePath.join(LAUNCHER_DIR, file);
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.writeFileSync(`${target}.next`, text);
    }
    for (const file of contents.keys()) {
      const target = NodePath.join(LAUNCHER_DIR, file);
      NodeFS.renameSync(`${target}.next`, target);
    }
    NodeFS.writeFileSync(marker, tree);
    log(`launcher updated to ${tree}`);
  } catch (cause) {
    log(`launcher not updated: ${plainProblem(cause)}`);
  }
}

// ---- commands from the launcher window

async function switchTo(branch: string) {
  const target = await git.remoteCommit(branch);
  if (target === undefined) {
    notice(`"${branch}" is no longer available.`, "problem");
    return;
  }
  const previous = { branch: settings.branch, title: settings.title };
  const listed = status.versions?.find((version) => version.branch === branch)?.label ?? "";
  const title = /^Try a fix: (.*)$/.exec(listed)?.[1] ?? "";
  const name = branch === BASE_BRANCH ? "the latest version" : `"${title || branch}"`;
  Object.assign(settings, { branch, title });
  // asked for by hand, so it gets another chance even if it failed before
  settings.bad = settings.bad.filter((commit) => commit !== target);
  saveSettings();
  phase("updating", `Switching to ${name}`);
  let moved = false;
  try {
    moved = await moveTo(target, { asked: true });
  } finally {
    if (!moved) {
      Object.assign(settings, previous);
      saveSettings();
      const head = await git.head();
      if (head) await showVersion(head);
    }
  }
  if (quitting) return;
  if (app.running) phase("running", "Running");
  else phase("failed", "Peeps Dev is not open");
  if (moved) notice(`You are now on ${name}.`);
}

async function listVersions() {
  try {
    await git.fetch();
  } catch {
    // offline: show what is known
  }
  const [branches, pulls] = await Promise.all([
    git.tryableBranches(BASE_BRANCH),
    fetchPullRequests(REPOSITORY),
  ]);
  show({
    versions: versionList(BASE_BRANCH, branches, pulls),
    versionsId: status.versionsId + 1,
  });
}

async function copyMyBots() {
  const { copied, alreadyThere, failed } = await copyBots(
    NodePath.join(REAL_HOME, "bots"),
    NodePath.join(HOME_DIR, "bots"),
    // a bot shows up once its folder is a project. the app's own command does that
    async (bot) => {
      try {
        await run(
          node,
          [
            ...[at("app/apps/server/dist/bin.mjs"), "project", "add", bot.path],
            ...["--title", bot.name, "--base-dir", HOME_DIR],
          ],
          {
            ...{ cwd: HOME_DIR, env: toolEnv(), logFile: LOG_FILE },
            ...{ timeoutMs: 60_000, label: "adding a bot" },
          },
        );
      } catch (cause) {
        log(`could not add ${bot.folder}: ${String(cause)}`);
        throw cause;
      }
    },
  );
  const parts = [
    copied.length > 0 ? `Copied into Peeps Dev: ${copied.map((bot) => bot.name).join(", ")}.` : "",
    alreadyThere.length > 0 ? `Already there, left alone: ${alreadyThere.join(", ")}.` : "",
    failed.length > 0 ? `Could not be copied: ${failed.join(", ")}.` : "",
  ].filter((part) => part !== "");
  notice(
    parts.join(" ") || "There are no bots in your installed Peeps yet.",
    failed.length > 0 ? "problem" : "info",
  );
}

async function openAgain() {
  if (app.running) return;
  try {
    await setUp();
  } catch (cause) {
    await startFailed(cause);
  }
}

async function startFailed(cause: unknown) {
  log(`start failed: ${cause instanceof Error ? cause.stack : String(cause)}`);
  await app.stop();
  phase("failed", "Peeps Dev could not open");
  notice(`It could not open (${plainProblem(cause)}). Press "Open" to try again.`, "problem", true);
}

async function windowClosed(code: number | null) {
  if (quitting) return;
  await app.stop();
  if (code === 0) {
    await quit();
    return;
  }
  phase("failed", "Peeps Dev closed by itself");
  notice('The app closed unexpectedly. Press "Open" to start it again.', "problem", true);
}

let quitting = false;
async function quit() {
  if (quitting) return;
  quitting = true;
  phase("stopped", "Closing");
  await git.settled();
  await killActive();
  await app.stop();
  await sweep();
  phase("closed", "Closed");
  process.exit(0);
}

/** Ends leftovers of an earlier run: anything running from inside our own folder. */
async function sweep() {
  if (process.platform !== "win32") return;
  const script = NodePath.join(LAUNCHER_DIR, "stop.ps1");
  try {
    await run(
      "powershell.exe",
      [
        ...["-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", script],
        ...["-Root", ROOT, "-Except", String(process.pid)],
      ],
      { cwd: ROOT, env: baseEnv(), timeoutMs: 60_000, label: "closing leftovers" },
    );
  } catch (cause) {
    log(`sweep: ${String(cause)}`);
  }
}

// ---- start

async function setUp() {
  NodeFS.mkdirSync(HOME_DIR, { recursive: true });
  if (NodeFS.readdirSync(HOME_DIR).length === 0) {
    NodeFS.writeFileSync(NodePath.join(HOME_DIR, HOME_MARKER), "Safe to delete with Peeps Dev.\n");
  }
  const firstRun = !NodeFS.existsSync(NodePath.join(APP_DIR, ".git"));
  if (firstRun) {
    phase("setup", "Downloading Peeps", 1, 5);
    await git.clone(settings.branch);
  }
  await git.finishInterruptedCheckout();
  let head = await git.head();
  const onBuild = head !== undefined && (await git.sourceOf(head)) !== undefined;
  const untouched = (await git.out(["ls-files", "-s", "--", "package.json"])) === "";
  if (!onBuild && untouched) {
    // fresh clone, nothing checked out yet, so there is nothing of anyone's to lose
    phase("setup", "Downloading Peeps", 1, 5);
    let target = await git.remoteCommit(settings.branch);
    if (target === undefined) {
      settings.branch = BASE_BRANCH;
      target = await git.remoteCommit(BASE_BRANCH);
    }
    if (target === undefined) throw new Error("the Peeps branch was not found on GitHub");
    const build = await git.buildCommit(target);
    await git.checkout(build);
    head = build;
  }
  if (head === undefined) throw new Error("the Peeps folder is empty");
  const key = await installKey(head);
  if (!isInstalled(key)) {
    phase("setup", "Installing the parts it needs (a few minutes, only this once)", 2, 5);
    await install(head, key);
  }
  await showVersion(head);
  phase(
    status.phase === "setup" && status.step > 0 ? "setup" : "starting",
    "Opening Peeps Dev",
    3,
    5,
  );
  await app.start(head);
  phase("running", "Running");
  await saveLauncher();
  await git.tidy();
}

// one thing at a time: an update never overlaps a switch, a copy or a close
let queue: Promise<void> = Promise.resolve();
function enqueue(job: () => Promise<void>): Promise<void> {
  queue = queue.then(async () => {
    if (quitting) return;
    try {
      await job();
    } catch (cause) {
      log(`job failed: ${cause instanceof Error ? cause.stack : String(cause)}`);
      notice(`Something went wrong (${plainProblem(cause)}).`, "problem");
      if (app.running) phase("running", "Running");
      else await app.stop();
      if (!app.running && status.phase !== "failed") phase("failed", "Peeps Dev is not open");
    }
  });
  return queue;
}

function command(line: string) {
  let message: { cmd?: string; branch?: string };
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  log(`command ${line}`);
  const { cmd, branch } = message;
  if (cmd === "quit") void quit();
  else if (cmd === "open") void enqueue(openAgain);
  else if (cmd === "versions") void enqueue(listVersions);
  else if (cmd === "copyBots") void enqueue(copyMyBots);
  else if (cmd === "check") void enqueue(checkForUpdates);
  else if (cmd === "switch" && branch) void enqueue(() => switchTo(branch));
}

NodeReadline.createInterface({ input: process.stdin })
  .on("line", command)
  .on("close", () => void quit());
process.on("SIGTERM", () => void quit());
process.on("SIGINT", () => void quit());

NodeFS.writeFileSync(LOG_FILE, "");
status.canCopyBots = NodeFS.existsSync(NodePath.join(REAL_HOME, "bots"));
phase("setup", "Starting up");
await sweep();
await enqueue(async () => {
  try {
    await setUp();
  } catch (cause) {
    if (quitting) return;
    await startFailed(cause);
  }
});
let checking = false;
setInterval(() => {
  // a check that waits behind a long job must not pile up
  if (checking || quitting || !NodeFS.existsSync(NodePath.join(APP_DIR, ".git"))) return;
  checking = true;
  void enqueue(checkForUpdates).finally(() => {
    checking = false;
  });
}, CHECK_EVERY_MS);
