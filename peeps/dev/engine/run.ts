// small child-process helpers. everything runs hidden and logs to files, never to a console.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";

export type Env = Record<string, string | undefined>;

export class CommandError extends Error {
  readonly output: string;
  constructor(label: string, output: string) {
    super(`${label} failed: ${output.trim().split("\n").slice(-6).join(" | ")}`);
    this.output = output;
  }
}

export interface RunOptions {
  readonly cwd: string;
  readonly env: Env;
  readonly input?: string;
  readonly logFile?: string;
  readonly timeoutMs?: number;
  readonly label?: string;
}

// children of a run that is still going, so quitting mid-install does not leave them behind
const active = new Set<NodeChildProcess.ChildProcess>();

export function run(
  command: string,
  args: readonly string[],
  options: RunOptions,
): Promise<string> {
  const label = options.label ?? `${command} ${args[0] ?? ""}`;
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, args, {
      cwd: options.cwd,
      env: options.env as NodeJS.ProcessEnv,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    active.add(child);
    let stdout = "";
    let all = "";
    const collect = (chunk: Buffer, isOut: boolean) => {
      const text = chunk.toString("utf8");
      if (isOut) stdout += text;
      all = (all + text).slice(-20_000);
      if (options.logFile) NodeFS.appendFileSync(options.logFile, text);
    };
    child.stdout.on("data", (chunk: Buffer) => collect(chunk, true));
    child.stderr.on("data", (chunk: Buffer) => collect(chunk, false));
    const timer = options.timeoutMs
      ? setTimeout(() => {
          all += "\ntimed out";
          void killTree(child.pid);
        }, options.timeoutMs)
      : undefined;
    child.on("error", (cause) => {
      clearTimeout(timer);
      active.delete(child);
      reject(new CommandError(label, String(cause)));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      active.delete(child);
      if (code === 0) resolve(stdout);
      else reject(new CommandError(label, all));
    });
    // a child that exits before reading its input is reported by its exit code
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input ?? "");
  });
}

export async function killActive(): Promise<void> {
  await Promise.all([...active].map((child) => killTree(child.pid)));
}

const quietly = (command: string, args: readonly string[]) =>
  new Promise<void>((resolve) => {
    const child = NodeChildProcess.spawn(command, args, { windowsHide: true, stdio: "ignore" });
    child.on("error", () => resolve());
    child.on("close", () => resolve());
  });

export async function killTree(pid: number | undefined): Promise<void> {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    await quietly("taskkill", ["/PID", String(pid), "/T", "/F"]);
    return;
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/** Asks a windowed app to close, the same as clicking its X. */
export async function askToClose(pid: number | undefined): Promise<void> {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    await quietly("taskkill", ["/PID", String(pid)]);
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // already gone
  }
}

export function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = NodeNet.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () =>
      server.close(() => resolve(true)),
    );
  });
}

export function canConnect(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = NodeNet.connect({ port, host: "127.0.0.1" });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
