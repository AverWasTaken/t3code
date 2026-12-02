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
  // `trusted_schedule` above never had a row: what is trusted is stored in full now, to be compared
  // with what ran.
  `
  CREATE TABLE confirmed_schedule (
    task_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    terms TEXT NOT NULL,
    confirmed_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX confirmed_schedule_project ON confirmed_schedule (project_id);
  CREATE TABLE confirmed_before (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    terms TEXT NOT NULL,
    until INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX confirmed_before_task ON confirmed_before (task_id);
  CREATE TABLE covered (
    thread_id TEXT NOT NULL,
    item TEXT NOT NULL,
    sha TEXT NOT NULL,
    project_id TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (thread_id, item)
  ) STRICT;
  `,
];
