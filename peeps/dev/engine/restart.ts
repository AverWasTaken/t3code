// when may an update restart the app? never while it is in use. this decides, asks the app's own
// database whether a bot or thread is working, and talks to the bar the app shows (web/badge.js).

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import { DatabaseSync } from "node:sqlite";

export const COUNTDOWN_MS = 30_000;

export interface Moment {
  readonly now: number;
  /** How long nobody has used the app's window. undefined: not known, so assume it is in use. */
  readonly unusedMs: number | undefined;
  /** A bot, thread or terminal is busy. undefined: not known, so assume it is. */
  readonly working: boolean | undefined;
  readonly idleMs: number;
  /** "Later" and "Cancel" hold everything back until then. */
  readonly laterUntil: number;
  /** False after a try that did not work: from then on only a person restarts it. */
  readonly mayRestartItself: boolean;
  readonly countdownEnds: number | undefined;
}

/** What to do with an update that needs a restart, right now. */
export function nextStep(moment: Moment): "bar" | "later" | "countdown" | "restart" {
  const { now, unusedMs, working, idleMs, laterUntil, mayRestartItself, countdownEnds } = moment;
  if (now < laterUntil) return "later";
  const quiet = working === false && unusedMs !== undefined && unusedMs >= idleMs;
  if (!quiet || !mayRestartItself) return "bar";
  return countdownEnds !== undefined && now >= countdownEnds ? "restart" : "countdown";
}

/**
 * Is a bot or thread working? Reads the app's database without changing it. A turn that waits for
 * an answer counts, a held message in the queue does not. undefined when it cannot be told (no
 * database yet, or upstream moved the tables), which keeps Peeps Dev from restarting by itself.
 */
export function anythingWorking(databaseFile: string): boolean | undefined {
  if (!NodeFS.existsSync(databaseFile)) return undefined;
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(databaseFile, { readOnly: true });
    database.exec("PRAGMA busy_timeout = 1000");
    const found = database
      .prepare(
        `SELECT
          EXISTS (
            SELECT 1 FROM orchestration_v2_projection_runs
            WHERE status NOT IN ('completed', 'interrupted', 'failed', 'cancelled', 'rolled_back')
              AND NOT (status = 'queued' AND coalesce(json_extract(payload_json, '$.queueHeld'), 0))
          ) AS runs,
          EXISTS (
            SELECT 1 FROM orchestration_v2_projection_provider_threads
            WHERE json_array_length(payload_json, '$.pendingBackgroundTasks') > 0
          ) AS tasks`,
      )
      .get() as { runs: number; tasks: number };
    return found.runs !== 0 || found.tasks !== 0;
  } catch {
    return undefined;
  } finally {
    database?.close();
  }
}

export interface BarState {
  readonly mode: "" | "ready" | "countdown" | "restarting";
  readonly restartAt: number;
  readonly working: boolean;
}

export type BarAction = "now" | "later";

/**
 * The bar inside the app asks here what to show and says which button was pressed. Only on this PC,
 * and only with the key that is in the app's version.json, so a web page cannot press the buttons.
 */
export async function serveBar(state: () => BarState, pressed: (action: BarAction) => void) {
  const key = NodeCrypto.randomBytes(24).toString("base64url");
  const server = NodeHttp.createServer((request, response) => {
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, {
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
        "content-type": "application/json",
      });
      response.end(JSON.stringify(body));
    };
    request.resume();
    if (request.url === `/${key}/state` && request.method === "GET") return answer(200, state());
    const action = /^\/([\w-]+)\/(now|later)$/.exec(request.url ?? "");
    if (action?.[1] !== key || request.method !== "POST") return answer(404, {});
    pressed(action[2] as BarAction);
    return answer(200, state());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}/${key}`, close: () => void server.close() };
}
