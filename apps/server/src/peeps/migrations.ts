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
  `
  CREATE TABLE bot_policy (
    project_id TEXT PRIMARY KEY,
    preset TEXT NOT NULL,
    mode TEXT NOT NULL,
    messages TEXT NOT NULL,
    schedules TEXT NOT NULL,
    turns_a_day INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE bot_pause (
    project_id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    reason TEXT NOT NULL,
    count INTEGER,
    at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE paused_schedule (
    project_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    title TEXT NOT NULL,
    was TEXT NOT NULL,
    PRIMARY KEY (project_id, task_id)
  ) STRICT;
  CREATE TABLE start (
    message_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    source TEXT NOT NULL,
    source_name TEXT,
    at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX start_project ON start (project_id, at);
  CREATE TABLE counted_from (
    project_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  ) STRICT;
  `,
];
