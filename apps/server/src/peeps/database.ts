// @effect-diagnostics nodeBuiltinImport:off - one synchronous native SQLite handle, opened read-only first to check the file.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Schema from "effect/Schema";

import { MIGRATIONS } from "./migrations.ts";

/** "PEEP". Says the file is ours, so another program's database is never migrated. */
const APPLICATION_ID = 0x50454550;

export const DatabaseProblem = Schema.Literals(["newer", "damaged", "busy"]);
export type DatabaseProblem = typeof DatabaseProblem.Type;

export class PeepsDatabaseError extends Schema.TaggedError<PeepsDatabaseError>()(
  "PeepsDatabaseError",
  { problem: DatabaseProblem, detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.detail;
  }
}

const problem = (kind: DatabaseProblem, detail: string, cause?: unknown) =>
  new PeepsDatabaseError({
    problem: kind,
    detail,
    ...(cause === undefined ? {} : { cause }),
  });

const isDatabaseError = Schema.is(PeepsDatabaseError);

export interface PeepsDatabase {
  readonly all: <Row>(sql: string, ...params: NodeSqlite.SQLInputValue[]) => Row[];
  readonly run: (sql: string, ...params: NodeSqlite.SQLInputValue[]) => number;
  /** All or nothing. The work is synchronous, so nothing else gets in between. */
  readonly together: <A>(work: () => A) => A;
  readonly close: () => void;
}

const pragma = (db: NodeSqlite.DatabaseSync, name: string) =>
  Number(Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0]);

const newest = MIGRATIONS.length;

// SQLITE_CORRUPT and SQLITE_NOTADB; node:sqlite reports extended codes whose low byte is the code.
const isDamage = (cause: unknown) =>
  typeof cause === "object" &&
  cause !== null &&
  "errcode" in cause &&
  typeof cause.errcode === "number" &&
  [11, 26].includes(cause.errcode & 0xff);

const asProblem = (file: string, cause: unknown) =>
  isDatabaseError(cause)
    ? cause
    : isDamage(cause)
      ? problem(
          "damaged",
          `${file} is damaged or is not a Peeps database. Peeps left it as it is. To start over, stop Peeps and move the file away.`,
          cause,
        )
      : problem("busy", `${file} could not be opened.`, cause);

/** Throws unless this build may write the file. Opened read-only, so a newer file stays byte for byte. */
function assertOurs(file: string) {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    const version = pragma(db, "user_version");
    const tables = Number(
      db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table'").get()?.n,
    );
    const fresh = version === 0 && tables === 0;
    if (!fresh && pragma(db, "application_id") !== APPLICATION_ID) {
      throw problem("damaged", `${file} is not a Peeps database. Peeps left it as it is.`);
    }
    if (version > newest) {
      throw problem(
        "newer",
        `${file} was written by a newer Peeps (${version}, this one knows ${newest}). Update Peeps. The file was not changed.`,
      );
    }
  } finally {
    db.close();
  }
}

function migrate(db: NodeSqlite.DatabaseSync) {
  if (pragma(db, "user_version") >= newest) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (let version = pragma(db, "user_version"); version < newest; version += 1) {
      db.exec(MIGRATIONS[version]!);
    }
    db.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
    db.exec(`PRAGMA user_version = ${newest}`);
    db.exec("COMMIT");
  } catch (cause) {
    db.exec("ROLLBACK");
    throw cause;
  }
}

/** Its own connection, not `SqlClient`: that tag means upstream's database everywhere else. */
export function openDatabase(file: string): PeepsDatabase {
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true, mode: 0o700 });
    if (NodeFS.existsSync(file)) assertOurs(file);
    // Made by us first, so sqlite never creates it with wider rights (ignored on Windows).
    else NodeFS.closeSync(NodeFS.openSync(file, "a", 0o600));
    db = new NodeSqlite.DatabaseSync(file);
    // Calls run on the event loop, so waiting for a lock stays short.
    db.exec("PRAGMA busy_timeout = 250");
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA trusted_schema = OFF");
    migrate(db);
    const open = db;
    return {
      all: <Row>(sql: string, ...params: NodeSqlite.SQLInputValue[]) =>
        open.prepare(sql).all(...params) as Row[],
      run: (sql, ...params) => Number(open.prepare(sql).run(...params).changes),
      together: (work) => {
        open.exec("BEGIN IMMEDIATE");
        try {
          const done = work();
          open.exec("COMMIT");
          return done;
        } catch (cause) {
          open.exec("ROLLBACK");
          throw cause;
        }
      },
      close: () => open.close(),
    };
  } catch (cause) {
    db?.close();
    throw asProblem(file, cause);
  }
}
