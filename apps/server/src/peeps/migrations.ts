/**
 * One entry per version of the file, oldest first. Only ever add to the end, and only add (tables,
 * columns, indexes): an entry that shipped is never edited. All pending ones run in one transaction.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE bot (
    project_id TEXT PRIMARY KEY,
    folder TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE trusted_schedule (
    task_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    thread_id TEXT,
    once INTEGER NOT NULL,
    prompt_sha TEXT NOT NULL,
    digest TEXT NOT NULL,
    trusted_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    project_id TEXT NOT NULL,
    thread_id TEXT,
    kind TEXT NOT NULL,
    result TEXT NOT NULL,
    target TEXT,
    digest TEXT,
    once_key TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE INDEX audit_project ON audit (project_id, id);
  `,
];
