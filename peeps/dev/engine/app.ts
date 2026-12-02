// builds and runs the app from the app folder: the web dev server (vite) plus the desktop window.
//
// upstream's `dev:desktop` does the same thing but first builds the whole web client for production
// (40 s on every start, for files nothing in dev reads), so the three parts are started directly
// with the environment scripts/dev-runner.ts gives them. everything binds 127.0.0.1.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { probeUrls } from "./classify.ts";
import { exitCodeText, rotateAppLog } from "./history.ts";
import { askToClose, canConnect, killTree, portIsFree, run, sleep, type Env } from "./run.ts";

const BASE_SERVER_PORT = 14873;
const BASE_WEB_PORT = 6833;
const READY_TIMEOUT_MS = 120_000;
const CLOSE_TIMEOUT_MS = 8_000;

/** The version itself is broken. Anything else (network, a busy PC) is worth another try. */
export class VersionError extends Error {}

export interface AppConfig {
  readonly appDir: string;
  readonly logDir: string;
  readonly homeDir: string;
  readonly node: () => string;
  /** For building and serving: the repo's own node first on PATH. */
  readonly toolEnv: () => Env;
  /** For the window itself: the person's own PATH, so agents in it run as they normally would. */
  readonly userEnv: Env;
  readonly onExit: (code: number | null) => void;
  readonly onStep: (step: "build" | "open") => void;
  readonly log: (text: string) => void;
}

export class App {
  readonly config: AppConfig;
  #web: NodeChildProcess.ChildProcess | undefined;
  #window: NodeChildProcess.ChildProcess | undefined;
  #ports: { server: number; web: number } | undefined;
  #builtCommit: string | undefined;
  #stopping = false;
  #appLogStart = 0;

  constructor(config: AppConfig) {
    this.config = config;
  }

  get running() {
    return this.#window !== undefined;
  }

  get windowPid() {
    return this.#window?.pid;
  }

  #path(...parts: string[]) {
    return NodePath.join(this.config.appDir, ...parts);
  }

  #vp = () => this.#path("node_modules/vite-plus/bin/vp");

  #builtMarker = () => NodePath.join(this.config.logDir, "../state/built-commit");

  /** Builds the server and desktop bundles for `commit` unless they already are. */
  async build(commit: string) {
    const marker = this.#builtMarker();
    if (this.#builtCommit === undefined && NodeFS.existsSync(marker)) {
      this.#builtCommit = NodeFS.readFileSync(marker, "utf8").trim();
    }
    const built =
      this.#builtCommit === commit &&
      NodeFS.existsSync(this.#path("apps/server/dist/bin.mjs")) &&
      NodeFS.existsSync(this.#path("apps/desktop/dist-electron/main.cjs"));
    if (built) return;
    this.#builtCommit = undefined;
    NodeFS.rmSync(marker, { force: true });
    const logFile = NodePath.join(this.config.logDir, "build.log");
    NodeFS.writeFileSync(logFile, "");
    const step = (cwd: string, args: readonly string[], label: string) =>
      run(this.config.node(), args, {
        cwd: this.#path(cwd),
        env: this.config.toolEnv(),
        logFile,
        timeoutMs: 600_000,
        label,
      });
    const steps = [
      step("apps/server", [this.#vp(), "pack"], "building the server part"),
      step(
        "apps/desktop",
        ["scripts/build-preview-annotation-css.mjs"],
        "building the window part",
      ).then(() => step("apps/desktop", [this.#vp(), "pack"], "building the window part")),
    ];
    // both finish before anything is said, so a failed one never leaves the other running
    const results = await Promise.allSettled(steps);
    const failed = results.find((result) => result.status === "rejected");
    if (failed)
      throw new VersionError(
        String(failed.reason?.message ?? failed.reason).split(" failed:")[0] + " did not work",
      );
    this.#builtCommit = commit;
    NodeFS.writeFileSync(marker, commit);
  }

  async #findPorts() {
    for (let offset = 0; offset < 200; offset += 1) {
      const ports = { server: BASE_SERVER_PORT + offset, web: BASE_WEB_PORT + offset };
      // 6000-6699 hold the ports browsers refuse to open; this range has none
      if ((await portIsFree(ports.server)) && (await portIsFree(ports.web))) return ports;
    }
    throw new Error("no free ports on this PC");
  }

  #env(base: Env, ports: { server: number; web: number }): Env {
    return {
      ...base,
      HOST: "127.0.0.1",
      PORT: String(ports.web),
      T3CODE_PORT: String(ports.server),
      T3CODE_HOME: this.config.homeDir,
      T3CODE_TELEMETRY_ENABLED: "false",
      VITE_DEV_SERVER_URL: `http://127.0.0.1:${ports.web}`,
      VITE_HTTP_URL: `http://127.0.0.1:${ports.server}`,
      VITE_WS_URL: `ws://127.0.0.1:${ports.server}`,
    };
  }

  #spawn(command: string, args: string[], cwd: string, env: Env, logName: string) {
    // appending, so the file can be shortened while it is being written (trimLiveLogs)
    const log = NodeFS.openSync(NodePath.join(this.config.logDir, logName), "a");
    const child = NodeChildProcess.spawn(command, args, {
      cwd: this.#path(cwd),
      env: env as NodeJS.ProcessEnv,
      windowsHide: true,
      stdio: ["ignore", log, log],
    });
    child.on("error", (cause) => {
      NodeFS.appendFileSync(NodePath.join(this.config.logDir, logName), `\n${String(cause)}\n`);
    });
    NodeFS.closeSync(log);
    return child;
  }

  electronPath() {
    const exe = process.platform === "win32" ? "electron.exe" : "electron";
    return this.#path("apps/desktop/node_modules/electron/dist", exe);
  }

  /** Builds if needed, opens the window, and resolves once the app really answers. */
  async start(commit: string, changedFiles: readonly string[] = []) {
    this.#stopping = false;
    this.config.onStep("build");
    const ports = await this.#findPorts();
    this.#ports = ports;
    const web = this.#spawn(
      this.config.node(),
      [this.#vp(), "dev"],
      "apps/web",
      this.#env(this.config.toolEnv(), ports),
      "web.log",
    );
    this.#web = web;
    web.once("exit", (code) => {
      if (this.#web === web) this.config.log(`the part that serves the screens exited: ${code}`);
    });
    await this.build(commit);
    if (this.#stopping) throw new Error("stopped");
    this.config.onStep("open");
    const appLog = NodePath.join(this.config.logDir, "app.log");
    try {
      rotateAppLog(this.config.logDir);
      NodeFS.rmSync(appLog, { force: true });
    } catch (cause) {
      this.config.log(`app log not moved: ${String(cause)}`);
    }
    this.#appLogStart = NodeFS.existsSync(appLog) ? NodeFS.statSync(appLog).size : 0;
    const app = this.#spawn(
      this.electronPath(),
      [`--t3code-dev-root=${this.#path("apps/desktop")}`, "dist-electron/main.cjs"],
      "apps/desktop",
      { ...this.#env(this.config.userEnv, ports), T3CODE_COMMIT_HASH: commit },
      "app.log",
    );
    this.#window = app;
    let exited: number | null | undefined;
    app.once("exit", (code) => {
      exited = code;
      this.config.log(`the app window exited: ${exitCodeText(code)}`);
      if (this.#window !== app) return;
      this.#window = undefined;
      if (!this.#stopping && ready) this.config.onExit(code);
    });
    let ready = false;
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (!ready) {
      if (this.#stopping) throw new Error("stopped");
      // someone can also close it while it starts. that says nothing about the version
      if (exited === 0) throw new Error("the app window was closed while it was starting");
      if (exited !== undefined)
        throw new VersionError("the app window stopped while it was starting");
      if (web.exitCode !== null) throw new VersionError("the part that serves the screens stopped");
      if (this.#serverCrashes() >= 3) throw new VersionError("the server part keeps stopping");
      if (Date.now() > deadline) throw new Error("the app did not answer in time");
      ready = (await canConnect(ports.server)) && (await this.#webAnswers());
      if (!ready) await sleep(250);
    }
    const broken = await this.brokenFiles(changedFiles);
    if (broken.length > 0)
      throw new VersionError(`these files do not compile: ${broken.join(", ")}`);
  }

  // the window restarts its server forever, waiting longer each time. three times is an answer
  #serverCrashes() {
    const bytes = NodeFS.readFileSync(NodePath.join(this.config.logDir, "app.log"));
    const text = bytes.subarray(this.#appLogStart).toString("utf8");
    return text.split("backend exited unexpectedly").length - 1;
  }

  async #webAnswers() {
    if (this.#ports === undefined) return false;
    try {
      const url = `http://127.0.0.1:${this.#ports.web}/`;
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      await response.arrayBuffer();
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Asks vite for the changed screens. A file that does not compile answers with status 500. */
  async brokenFiles(changedFiles: readonly string[]): Promise<string[]> {
    if (this.#ports === undefined) return [];
    const broken: string[] = [];
    for (const url of ["/src/main.tsx", ...probeUrls(changedFiles)]) {
      if (!NodeFS.existsSync(this.#path("apps/web", url))) continue;
      try {
        const response = await fetch(`http://127.0.0.1:${this.#ports.web}${url}`, {
          headers: { accept: "*/*" },
          signal: AbortSignal.timeout(60_000),
        });
        await response.arrayBuffer();
        if (response.status >= 500) broken.push(url);
      } catch {
        broken.push(url);
      }
    }
    return broken;
  }

  async stop() {
    this.#stopping = true;
    const app = this.#window;
    const web = this.#web;
    this.#window = undefined;
    this.#web = undefined;
    if (app && app.exitCode === null) {
      const gone = new Promise<boolean>((resolve) => {
        app.once("exit", () => resolve(true));
        setTimeout(() => resolve(false), CLOSE_TIMEOUT_MS).unref();
      });
      await askToClose(app.pid);
      if (!(await gone)) await killTree(app.pid);
    }
    if (web && web.exitCode === null) await killTree(web.pid);
    const ports = this.#ports;
    this.#ports = undefined;
    if (!ports) return;
    for (let tries = 0; tries < 40; tries += 1) {
      if ((await portIsFree(ports.server)) && (await portIsFree(ports.web))) return;
      await sleep(250);
    }
  }
}
