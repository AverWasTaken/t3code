// @effect-diagnostics nodeBuiltinImport:off - plain file checks around a synchronous module.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

import * as Audit from "./audit.ts";
import { openDatabase, PeepsDatabaseError } from "./database.ts";
import { MIGRATIONS } from "./migrations.ts";

let folder: string;
let file: string;
beforeEach(() => {
  folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "peeps-db-"));
  file = NodePath.join(folder, "peeps", "peeps.sqlite");
});
afterEach(() => NodeFS.rmSync(folder, { recursive: true, force: true }));

const problemOf = () => {
  try {
    openDatabase(file).close();
    return null;
  } catch (cause) {
    assert.instanceOf(cause, PeepsDatabaseError);
    return cause as PeepsDatabaseError;
  }
};

const rawly = (work: (db: NodeSqlite.DatabaseSync) => void) => {
  const db = new NodeSqlite.DatabaseSync(file);
  work(db);
  db.close();
};

const entry = (onceKey: string): Audit.AuditEntry => ({
  projectId: "project",
  threadId: "thread",
  kind: "bot.refused",
  result: "subagent",
  onceKey,
});

describe("Peeps' database", () => {
  it("is made once, for its owner only, and opened again", () => {
    openDatabase(file).close();
    if (NodePath.sep === "/") {
      assert.equal(NodeFS.statSync(file).mode & 0o777, 0o600);
      assert.equal(NodeFS.statSync(NodePath.dirname(file)).mode & 0o777, 0o700);
    }
    const db = openDatabase(file);
    Audit.record(db, entry("a"), "2026-12-02T00:00:00.000Z");
    db.close();
    const again = openDatabase(file);
    assert.equal(Audit.page(again, "project", { before: null, limit: 10 }).items.length, 1);
    again.close();
  });

  it("leaves a newer file exactly as it is", () => {
    openDatabase(file).close();
    rawly((db) => db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`));
    const before = NodeFS.readFileSync(file);
    const problem = problemOf();
    assert.equal(problem?.problem, "newer");
    assert.include(problem!.message, "newer version");
    assert.isTrue(before.equals(NodeFS.readFileSync(file)));
    // sqlite makes an empty log next to the file even for a reader; nothing may be in it.
    const log = `${file}-wal`;
    assert.equal(NodeFS.existsSync(log) ? NodeFS.statSync(log).size : 0, 0);
  });

  it("leaves a file that is not a database alone", () => {
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    const junk = "definitely not sqlite ".repeat(400);
    NodeFS.writeFileSync(file, junk);
    assert.equal(problemOf()?.problem, "damaged");
    assert.equal(NodeFS.readFileSync(file, "utf8"), junk);
  });

  it("leaves another program's database alone", () => {
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    rawly((db) => db.exec("CREATE TABLE theirs (a)"));
    assert.equal(problemOf()?.problem, "damaged");
    rawly((db) => assert.equal(db.prepare("SELECT count(*) AS n FROM theirs").get()?.n, 0));
  });

  it("can be opened again after it could not", () => {
    NodeFS.mkdirSync(folder, { recursive: true });
    NodeFS.writeFileSync(NodePath.dirname(file), "a file where the folder goes");
    assert.equal(problemOf()?.problem, "busy");
    NodeFS.rmSync(NodePath.dirname(file));
    assert.isNull(problemOf());
  });

  it("says so when another program holds it, and goes on after", () => {
    openDatabase(file).close();
    const other = new NodeSqlite.DatabaseSync(file);
    other.exec("BEGIN IMMEDIATE");
    const db = openDatabase(file);
    assert.throws(() => Audit.record(db, entry("b"), "2026-12-02T00:00:00.000Z"));
    other.exec("ROLLBACK");
    other.close();
    assert.equal(Audit.record(db, entry("b"), "2026-12-02T00:00:00.000Z"), 1);
    db.close();
  });
});

describe("the activity log", () => {
  it("keeps one line per key, pages newest first and forgets after 90 days", async () => {
    const DateTime = await import("effect/DateTime");
    const db = openDatabase(file);
    for (let n = 0; n < 250; n += 1) {
      Audit.record(
        db,
        entry(`key ${n % 25}`),
        `2026-12-02T00:00:${String(n % 25).padStart(2, "0")}.000Z`,
      );
    }
    Audit.record(db, { ...entry("old"), projectId: "project" }, "2026-01-01T00:00:00.000Z");
    Audit.record(db, { ...entry("theirs"), projectId: "other" }, "2026-12-02T00:00:00.000Z");
    const first = Audit.page(db, "project", { before: null, limit: 20 });
    assert.equal(first.items.length, 20);
    const second = Audit.page(db, "project", { before: first.next, limit: 20 });
    assert.equal(second.items.length, 6);
    assert.isNull(second.next);
    assert.equal(new Set([...first.items, ...second.items].map((row) => row.id)).size, 26);
    Audit.prune(db, DateTime.makeUnsafe("2026-12-02T00:00:00.000Z"));
    assert.equal(Audit.page(db, "project", { before: null, limit: 9999 }).items.length, 25);
    db.close();
  });
});
