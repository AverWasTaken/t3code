import * as DateTime from "effect/DateTime";

import type { PeepsDatabase } from "./database.ts";

export type AuditKind =
  | "bot.noticed"
  | "bot.confirmed"
  | "bot.list"
  | "bot.refused"
  | "chat.covered"
  | "schedule.trusted"
  | "schedule.off"
  | "policy.set"
  | "bot.paused"
  | "bot.resumed"
  | "run.stopped"
  | "message.dropped";

export interface AuditEntry {
  readonly projectId: string;
  readonly threadId: string | null;
  readonly kind: AuditKind;
  readonly result: string;
  readonly target?: string | undefined;
  readonly digest?: string | undefined;
  /** One line per key, so a bot that asks in a loop can't fill the log. */
  readonly onceKey: string;
}

export interface AuditRow {
  readonly id: number;
  readonly at: string;
  readonly threadId: string | null;
  readonly kind: string;
  readonly result: string;
  readonly target: string | null;
}

const KEEP_DAYS = 90;
export const MAX_PAGE = 100;

export const record = (db: PeepsDatabase, entry: AuditEntry, at: string) =>
  db.run(
    `INSERT INTO audit (at, project_id, thread_id, kind, result, target, digest, once_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (once_key) DO NOTHING`,
    at,
    entry.projectId,
    entry.threadId,
    entry.kind,
    entry.result,
    entry.target ?? null,
    entry.digest ?? null,
    entry.onceKey,
  );

export const prune = (db: PeepsDatabase, now: DateTime.Utc) =>
  db.run(
    "DELETE FROM audit WHERE at < ?",
    DateTime.formatIso(DateTime.subtract(now, { days: KEEP_DAYS })),
  );

/** Newest first. `next` is the cursor for the page after this one. */
export function page(
  db: PeepsDatabase,
  projectId: string,
  options: { readonly before: number | null; readonly limit: number },
) {
  const limit = Math.max(1, Math.min(MAX_PAGE, options.limit));
  const rows = db.all<AuditRow>(
    `SELECT id, at, thread_id AS "threadId", kind, result, target FROM audit
     WHERE project_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
    projectId,
    options.before ?? Number.MAX_SAFE_INTEGER,
    limit + 1,
  );
  const items = rows.slice(0, limit);
  return { items, next: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
}
