import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { oneLine, readAbout } from "./about.ts";
import * as Audit from "./audit.ts";
import { botFolderName, isBotProject } from "./botFolder.ts";
import { openDatabase, PeepsDatabaseError, type PeepsDatabase } from "./database.ts";
import { makeIdentity, type Refusal } from "./identity.ts";
import { trustOf, type TrustedSchedule } from "./trustedSchedule.ts";
import * as Upstream from "./upstream.ts";

const isDatabaseError = Schema.is(PeepsDatabaseError);

const DAY_MS = 24 * 60 * 60_000;
const MAX_BOTS = 100;
const MAX_CHATS = 30;

export interface ListedBot {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly awake: boolean;
  readonly you: boolean;
}

export interface BotChat {
  readonly threadId: ThreadId;
  readonly counts: boolean;
  readonly why: Refusal | null;
}

export type BotIdentity =
  | { readonly counts: true; readonly chats: readonly BotChat[] }
  | { readonly counts: false; readonly why: Refusal; readonly chats: readonly BotChat[] };

interface Caller {
  readonly threadId: ThreadId;
  readonly subagent: boolean;
}

const make = Effect.gen(function* () {
  const upstream = yield* Upstream.PeepsUpstream;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const file = path.join(upstream.stateDir, "peeps", "peeps.sqlite");

  // Opened on first use, so a server without bots has no file. A file this build must not touch
  // stays closed until the next start; anything else, like a full disk, is tried again.
  let opened: PeepsDatabase | PeepsDatabaseError | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (opened !== undefined && !isDatabaseError(opened)) opened.close();
    }),
  );
  const asBusy = (cause: unknown) =>
    isDatabaseError(cause)
      ? cause
      : new PeepsDatabaseError({
          problem: "busy",
          detail: "Peeps' database did not answer.",
          cause,
        });
  /** Only for projects T3 itself marks as deleted: an archived bot can come back. */
  const forgetDeletedBots = Effect.fn("Peeps.forgetDeletedBots")(
    function* (db: PeepsDatabase) {
      const known = yield* Effect.try({
        try: () =>
          db.all<{ id: string }>(
            "SELECT project_id AS id FROM bot UNION SELECT project_id FROM trusted_schedule",
          ),
        catch: asBusy,
      });
      const gone = yield* upstream.deletedProjects(known.map((row) => row.id as ProjectId));
      yield* Effect.try({
        try: () => {
          for (const id of gone) {
            db.run("DELETE FROM bot WHERE project_id = ?", id);
            db.run("DELETE FROM trusted_schedule WHERE project_id = ?", id);
          }
        },
        catch: asBusy,
      });
    },
    Effect.catchCause((cause) => Effect.logWarning("peeps could not tidy its data", { cause })),
  );

  let tidied = 0;
  /** At the start and once a day, since a server that stays on never opens the file again. */
  const tidy = Effect.fn("Peeps.tidy")(function* (db: PeepsDatabase, now: DateTime.Utc) {
    tidied = DateTime.toEpochMillis(now);
    yield* Effect.try({ try: () => Audit.prune(db, now), catch: asBusy });
    yield* forgetDeletedBots(db);
  });

  const open = Effect.gen(function* () {
    const now = yield* DateTime.now;
    // Two callers can get here at once; the second one takes what the first opened.
    if (opened !== undefined && !isDatabaseError(opened)) return opened;
    const db = yield* Effect.try({ try: () => (opened = openDatabase(file)), catch: asBusy });
    yield* tidy(db, now);
    return db;
  }).pipe(
    Effect.tapError((problem) => {
      if (problem.problem !== "busy") opened = problem;
      return Effect.logWarning(problem.message, { problem: problem.problem });
    }),
  );
  const database = Effect.suspend(() =>
    opened === undefined
      ? open
      : isDatabaseError(opened)
        ? Effect.fail(opened)
        : Effect.succeed(opened),
  );

  const query = <A>(read: (db: PeepsDatabase) => A) =>
    database.pipe(Effect.flatMap((db) => Effect.try({ try: () => read(db), catch: asBusy })));

  /** Reading never makes the file: without one there is nothing to read. */
  const look = <A>(nothing: A, read: (db: PeepsDatabase) => A) =>
    Effect.suspend(() =>
      opened === undefined
        ? fs.exists(file).pipe(
            Effect.orElseSucceed(() => true),
            Effect.flatMap((exists) => (exists ? query(read) : Effect.succeed(nothing))),
          )
        : query(read),
    );

  const identity = makeIdentity(upstream, {
    folderOf: (projectId) =>
      look(
        null,
        (db) =>
          db.all<{ folder: string }>("SELECT folder FROM bot WHERE project_id = ?", projectId)[0]
            ?.folder ?? null,
      ),
    trusted: (taskId) =>
      look<TrustedSchedule | undefined>(undefined, (db) => {
        const row = db.all<{
          taskId: string;
          projectId: string;
          threadId: string | null;
          once: number;
          promptSha: string;
          digest: string;
        }>(
          `SELECT task_id AS "taskId", project_id AS "projectId", thread_id AS "threadId", once,
                  prompt_sha AS "promptSha", digest
           FROM trusted_schedule WHERE task_id = ?`,
          taskId,
        )[0];
        return row === undefined
          ? undefined
          : ({ ...row, once: row.once === 1 } satisfies TrustedSchedule);
      }),
  });

  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const note = Effect.fn("Peeps.note")(
    function* (entry: Audit.AuditEntry) {
      const at = yield* DateTime.now;
      const db = yield* database;
      if (DateTime.toEpochMillis(at) - tidied > DAY_MS) yield* tidy(db, at);
      yield* query((current) => Audit.record(current, entry, DateTime.formatIso(at)));
    },
    (effect) => Effect.ignore(effect),
  );

  /** The first time a bot's own chat uses Peeps, its folder is written down. */
  const notice = Effect.fn("Peeps.notice")(function* (project: Upstream.Project) {
    const folder = botFolderName(project.workspaceRoot, upstream.baseDir);
    if (folder === null) return;
    const at = yield* now;
    yield* query((db) => {
      const added = db.run(
        "INSERT INTO bot (project_id, folder, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
        project.id,
        folder,
        at,
      );
      if (added === 0) return;
      const onceKey = `noticed:${project.id}:${at}`;
      Audit.record(
        db,
        { projectId: project.id, threadId: null, kind: "bot.noticed", result: "ok", onceKey },
        at,
      );
    });
  });

  const refusedNote = (
    project: Upstream.Project,
    threadId: ThreadId,
    tool: string,
    why: Refusal,
    runId: string | null,
  ) =>
    note({
      projectId: project.id,
      threadId,
      kind: "bot.refused",
      result: why,
      target: tool,
      onceKey: `refused:${project.id}:${threadId}:${runId ?? "-"}:${tool}:${why}`,
    });

  const about = (project: Upstream.Project) =>
    Effect.promise(() => readAbout(project.workspaceRoot));

  const listBots = Effect.fn("Peeps.listBots")(function* (self: Upstream.Project) {
    const all = (yield* upstream.projects).filter((project) =>
      isBotProject(project, upstream.baseDir),
    );
    const awake = yield* upstream.awakeProjects(all.map((project) => project.id));
    return yield* Effect.forEach(
      all.slice(0, MAX_BOTS),
      (project) =>
        Effect.map(about(project), (text): ListedBot => ({
          id: project.id,
          name: oneLine(project.title, 60),
          about: text,
          awake: awake.has(project.id),
          you: project.id === self.id,
        })),
      { concurrency: 8 },
    );
  });

  return {
    /** Rule 1 alone: whether the thread is offered the bot tools at all. */
    offersTools: (caller: Caller) =>
      identity.threadVerdict(caller.threadId, caller).pipe(Effect.map((verdict) => verdict.ok)),

    /** Rule 1 and 2. Every bot tool starts here, on every call. */
    actAsBot: Effect.fn("Peeps.actAsBot")(function* (caller: Caller, tool: string) {
      const verdict = yield* identity.threadVerdict(caller.threadId, caller);
      if (!verdict.ok) {
        if (verdict.project !== null) {
          yield* refusedNote(verdict.project, caller.threadId, tool, verdict.why, null);
        }
        return { ok: false, why: verdict.why } as const;
      }
      const turn = yield* identity.turnVerdict(verdict.thread);
      if (turn.why !== null) {
        yield* refusedNote(verdict.project, caller.threadId, tool, turn.why, turn.runId);
        return { ok: false, why: turn.why } as const;
      }
      const noticed = yield* Effect.exit(notice(verdict.project));
      if (noticed._tag === "Failure") return { ok: false, why: "unreadable" } as const;
      yield* note({
        projectId: verdict.project.id,
        threadId: caller.threadId,
        kind: "bot.list",
        result: "ok",
        target: tool,
        onceKey: `used:${verdict.project.id}:${caller.threadId}:${turn.runId}:${tool}`,
      });
      return { ok: true, project: verdict.project, thread: verdict.thread } as const;
    }),

    listBots,

    /** The owner agrees to a schedule as it is now. Its button comes with slice 3b. */
    trustSchedule: Effect.fn("Peeps.trustSchedule")(function* (taskId: string) {
      const task = yield* upstream.task(taskId);
      if (task === null) return false;
      const trust = trustOf(task);
      const at = yield* now;
      yield* query((db) =>
        db.run(
          `INSERT OR REPLACE INTO trusted_schedule
             (task_id, project_id, thread_id, once, prompt_sha, digest, trusted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          trust.taskId,
          trust.projectId,
          trust.threadId,
          trust.once ? 1 : 0,
          trust.promptSha,
          trust.digest,
          at,
        ),
      );
      return true;
    }),

    /** Null when the project is not a bot here. Never writes. */
    bot: (projectId: string) =>
      upstream
        .project(projectId as ProjectId)
        .pipe(
          Effect.map((project) =>
            project !== null && isBotProject(project, upstream.baseDir) ? project : null,
          ),
        ),

    identityOf: Effect.fn("Peeps.identityOf")(function* (project: Upstream.Project) {
      const ids = yield* upstream.projectThreads(project.id, MAX_CHATS);
      const chats = yield* Effect.forEach(
        ids,
        (threadId) =>
          identity.threadVerdict(threadId, { subagent: false }).pipe(
            Effect.map((verdict): BotChat => ({
              threadId,
              counts: verdict.ok,
              why: verdict.ok ? null : verdict.why,
            })),
          ),
        { concurrency: 4 },
      );
      const bot = yield* identity.isBot(project);
      const result: BotIdentity = bot
        ? { counts: true, chats }
        : { counts: false, why: "moved", chats };
      return result;
    }),

    activityOf: Effect.fn("Peeps.activityOf")(function* (
      project: Upstream.Project,
      options: { readonly before: number | null; readonly limit: number },
    ) {
      const page = yield* look({ items: [], next: null } as ReturnType<typeof Audit.page>, (db) =>
        Audit.page(db, project.id, options),
      );
      return { ...page, counts: yield* identity.isBot(project) };
    }),
  };
});

export class PeepsRuntime extends Context.Service<PeepsRuntime, Effect.Success<typeof make>>()(
  "t3/peeps/runtime/PeepsRuntime",
) {}

export const layer = Layer.effect(PeepsRuntime, make).pipe(Layer.provide(Upstream.layer));
