// what happened to earlier runs: the logs of the last ten, and how the app last closed, so a crash
// can be told apart from a restart.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const KEEP_RUNS = 10;
const KEEP_EVENTS = 60;
const MAX_KEPT_LOG = 512 * 1024;
const MAX_LIVE_LOG = 5 * 1024 * 1024;

// ---- how it closed

export type Why =
  | "normal"
  | "update"
  | "switch"
  | "windows"
  | "app-restart"
  | "pc-off"
  | "app-exited"
  | "engine-stopped"
  | "launcher-stopped"
  | "could-not-open";

export interface Event {
  readonly at: number;
  readonly event: "opened" | "closed";
  readonly version: string;
  readonly why?: Why;
  readonly exitCode?: number | null;
}

/** 3221225477 means nothing to anyone, 0xC0000005 can be looked up. */
export function exitCodeText(code: number | null | undefined): string {
  if (code === null || code === undefined) return "no exit code";
  return code > 0xffff ? `exit code 0x${code.toString(16).toUpperCase()}` : `exit code ${code}`;
}

export function lastTimeText(closed: Event, now = Date.now()): string {
  const at = new Date(closed.at);
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const sameDay = at.toDateString() === new Date(now).toDateString();
  const day = at.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const when = sameDay ? time : `${day}, ${time}`;
  switch (closed.why) {
    case "update":
      return `Last time: restarted for an update (${when}).`;
    case "switch":
      return `Last time: restarted to switch versions (${when}).`;
    case "windows":
      return `Last time: Windows shut down or signed out (${when}).`;
    case "app-restart":
      return `Last time: restarted because a setting needed it (${when}).`;
    case "pc-off":
      return "Last time: the PC was turned off while it was open.";
    case "app-exited":
      return `Last time: stopped unexpectedly (${when}, ${exitCodeText(closed.exitCode)}), see log.`;
    case "could-not-open":
      return `Last time: could not open (${when}), see log.`;
    case "engine-stopped":
    case "launcher-stopped":
      return "Last time: stopped unexpectedly, see log.";
    default:
      return `Last time: closed normally (${when}).`;
  }
}

export const wasUnexpected = (closed: Event | undefined) =>
  closed?.why === "app-exited" ||
  closed?.why === "could-not-open" ||
  closed?.why === "engine-stopped" ||
  closed?.why === "launcher-stopped";

export class History {
  readonly #file: string;
  #events: Event[];

  constructor(file: string) {
    this.#file = file;
    try {
      const read: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
      this.#events = Array.isArray(read) ? (read as Event[]) : [];
    } catch {
      this.#events = [];
    }
  }

  get lastClose() {
    return this.#events.findLast((event) => event.event === "closed");
  }

  get isOpen() {
    return this.#events.at(-1)?.event === "opened";
  }

  #add(event: Event) {
    this.#events = [...this.#events, event].slice(-KEEP_EVENTS);
    // straight to disk: the next thing that happens may be the end of this process
    NodeFS.writeFileSync(this.#file, `${JSON.stringify(this.#events, null, 1)}\n`);
  }

  opened(version: string) {
    this.#add({ at: Date.now(), event: "opened", version });
  }

  /** Only counts once: the first reason is the real one, what follows is cleaning up. */
  closed(why: Why, exitCode?: number | null) {
    const last = this.#events.at(-1);
    if (last?.event !== "opened" && why !== "could-not-open") return;
    const version = last?.version ?? "";
    this.#add({
      ...{ at: Date.now(), event: "closed", version, why },
      ...(exitCode === undefined ? {} : { exitCode }),
    });
  }

  /** At start: an "opened" with nothing after it means the last run never got to say why. */
  noticeLostRun(bootedAt: number) {
    const last = this.#events.at(-1);
    if (last?.event !== "opened") return;
    this.closed(last.at < bootedAt ? "pc-off" : "engine-stopped");
  }
}

// ---- logs

/**
 * What an app log may keep: log lines up to the first quote or bracket, which error it was, and
 * stack frames. Everything else (payloads, message text) is dropped, so chats stay out of it.
 */
export function withoutContent(text: string): string {
  const kept: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    // oxlint-disable-next-line no-control-regex -- colours
    const line = raw.replace(/\u001b\[[0-9;]*m/g, "");
    // an error's message may quote anything, its name and system code do not
    const error = /^\s*(?:\[cause\]: )?(?:Uncaught )?(\w*Error)\b.*?(\bE[A-Z]{3,}\b)?$/.exec(line);
    if (error) {
      kept.push(`    ${error[1]}${error[2] ? ` ${error[2]}` : ""}`);
      continue;
    }
    const frame = /^\s+at (?:[^"'`]{1,120} \()?\S+:\d+:\d+\)?/.exec(line);
    if (frame) {
      kept.push(frame[0].slice(0, 240));
      continue;
    }
    if (!/^\[\d\d:\d\d:\d\d[.\d]*\] [A-Z]+ /.test(line) || line.includes("Sent HTTP response"))
      continue;
    kept.push(line.replace(/["'`{“‘].*$/, "…").slice(0, 160));
  }
  return kept.join("\n");
}

function tail(file: string, max: number): string {
  const size = NodeFS.statSync(file).size;
  const length = Math.min(size, max);
  const buffer = Buffer.alloc(length);
  const handle = NodeFS.openSync(file, "r");
  try {
    NodeFS.readSync(handle, buffer, 0, length, size - length);
  } finally {
    NodeFS.closeSync(handle);
  }
  return buffer.toString("utf8");
}

/** Puts a finished log next to the older ones, cut to a sensible size. */
function keepLog(from: string, to: string) {
  const text = tail(from, MAX_LIVE_LOG);
  const name = NodePath.basename(from);
  const kept = name.startsWith("app") ? withoutContent(text) : text;
  NodeFS.writeFileSync(to, Buffer.from(kept, "utf8").subarray(-MAX_KEPT_LOG));
}

const logFiles = (dir: string) =>
  NodeFS.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".log"))
    .map((entry) => entry.name);

/** Moves the logs of the run before this one to logs/older/<when>, and forgets the oldest runs. */
export function archiveLogs(logDir: string, keep = KEEP_RUNS): string | undefined {
  const names = logFiles(logDir);
  const olderDir = NodePath.join(logDir, "older");
  let target: string | undefined;
  if (names.length > 0) {
    const newest = Math.max(
      ...names.map((name) => NodeFS.statSync(NodePath.join(logDir, name)).mtimeMs),
    );
    const stamp = new Date(newest).toISOString().slice(0, 19).replaceAll(":", "-");
    target = NodePath.join(olderDir, stamp);
    NodeFS.mkdirSync(target, { recursive: true });
    for (const name of names) {
      const from = NodePath.join(logDir, name);
      keepLog(from, NodePath.join(target, name));
      NodeFS.rmSync(from, { force: true });
    }
  }
  if (NodeFS.existsSync(olderDir)) {
    // the run that is starting is one of them
    for (const old of NodeFS.readdirSync(olderDir)
      .toSorted()
      .slice(0, -(keep - 1))) {
      NodeFS.rmSync(NodePath.join(olderDir, old), { recursive: true, force: true });
    }
  }
  return target;
}

/** The app log of before a restart in the same run: app.log -> app-1.log (the newest) to app-4.log. */
export function rotateAppLog(logDir: string, keep = 4) {
  const at = (n: number) => NodePath.join(logDir, n === 0 ? "app.log" : `app-${n}.log`);
  if (!NodeFS.existsSync(at(0))) return;
  for (let n = keep - 1; n >= 1; n -= 1) {
    if (NodeFS.existsSync(at(n))) NodeFS.renameSync(at(n), at(n + 1));
  }
  keepLog(at(0), at(1));
}

/** A run that stays open for weeks must not fill the disk. */
export function trimLiveLogs(logDir: string, max = MAX_LIVE_LOG) {
  for (const name of logFiles(logDir)) {
    const file = NodePath.join(logDir, name);
    if (NodeFS.statSync(file).size <= max) continue;
    const kept = tail(file, Math.floor(max / 5));
    // programs that are writing to it append, so they simply go on after this
    NodeFS.writeFileSync(file, `(older lines removed)\n${kept}`);
  }
}
