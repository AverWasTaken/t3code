import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { oneLine, readAbout } from "./about.ts";
import * as Audit from "./audit.ts";
import { botFolderName, isBotProject } from "./botFolder.ts";
import { openDatabase, PeepsDatabaseError, type PeepsDatabase } from "./database.ts";
import type { Foreign } from "./history.ts";
import { makeLimits } from "./limits.ts";
import type { Preset } from "./policy.ts";
import { makeIdentity, type BotStanding, type Refusal } from "./identity.ts";
import {
  canBeTrusted,
  canonical,
  sameTerms,
  sha,
  termsOf,
  type ScheduleTerms,
  type TrustedSchedule,
} from "./trustedSchedule.ts";
import * as Upstream from "./upstream.ts";

const isDatabaseError = Schema.is(PeepsDatabaseError);

const DAY_MS = 24 * 60 * 60_000;
const MAX_BOTS = 100;
const MAX_CHATS = 30;
const MAX_FOREIGN = 50;
const TICK = "15 seconds";
const MAX_EARLIER = 50;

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
  /** The owner can look at what came in and allow the tools here again. */
  readonly canAsk: boolean;
}

export interface BotIdentity {
  readonly counts: boolean;
  readonly why: Refusal | null;
  /** Where the bot's project points now, and where Peeps knows it from. The owner confirms these. */
  readonly folder: string;
  /** The whole path of that folder, for the owner to look at. */
  readonly path: string;
  readonly knownFolder: string | null;
  readonly chats: readonly BotChat[];
}

/** What the owner is asked about when bot tools stopped in a chat. */
export interface ChatQuestion {
  readonly items: readonly {
    readonly key: string;
    readonly why: Refusal;
    readonly at: string | null;
    readonly from: Foreign["from"]["kind"];
    /** The bot whose chat it is, null for a chat that isn't a bot's. */
    readonly bot: string | null;
    /** The chat's or the schedule's name, null when it is gone or there is none. */
    readonly name: string | null;
    readonly text: string | null;
  }[];
  /** Of exactly these items. Sent back with the click. */
  readonly digest: string;
  /** Why the click is not offered, or null. */
  readonly blocked: "not-the-bot" | "working" | "cannot-be-shown" | "too-many" | null;
  readonly why: Refusal | null;
}

export interface ScheduleState {
  readonly taskId: string;
  readonly terms: ScheduleTerms;
  readonly state: "confirmed" | "changed" | "not-confirmed";
  /** Only runs in the bot's own folder can be compared afterwards. */
  readonly canBeTrusted: boolean;
}

export type ConfirmResult = "ok" | "changed" | "taken" | "not-a-bot";
export type CoverResult = "ok" | "changed" | "blocked" | "not-the-bot";
export type TrustResult = "ok" | "changed" | "gone" | "cannot";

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
            `SELECT project_id AS id FROM bot UNION SELECT project_id FROM confirmed_schedule
             UNION SELECT project_id FROM covered UNION SELECT project_id FROM bot_policy
             UNION SELECT project_id FROM bot_pause UNION SELECT project_id FROM start`,
          ),
        catch: asBusy,
      });
      const gone = yield* upstream.deletedProjects(known.map((row) => row.id as ProjectId));
      yield* Effect.try({
        try: () => {
          for (const id of gone) {
            db.run("DELETE FROM bot WHERE project_id = ?", id);
            db.run("DELETE FROM confirmed_schedule WHERE project_id = ?", id);
            db.run("DELETE FROM confirmed_before WHERE project_id = ?", id);
            db.run("DELETE FROM covered WHERE project_id = ?", id);
            limits.forget(db, id);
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

  const trusted = (taskId: string) =>
    look<TrustedSchedule | undefined>(undefined, (db) => {
      const row = db.all<{ terms: string; confirmedAt: string }>(
        `SELECT terms, confirmed_at AS "confirmedAt" FROM confirmed_schedule WHERE task_id = ?`,
        taskId,
      )[0];
      if (row === undefined) return undefined;
      const earlier = db.all<{ terms: string; until: number }>(
        "SELECT terms, until FROM confirmed_before WHERE task_id = ? ORDER BY id DESC",
        taskId,
      );
      return {
        taskId,
        terms: JSON.parse(row.terms) as ScheduleTerms,
        confirmedAt: row.confirmedAt,
        earlier: earlier.map((one) => ({
          terms: JSON.parse(one.terms) as ScheduleTerms,
          until: one.until,
        })),
      };
    });

  const folderOf = (projectId: string) =>
    look(
      null,
      (db) =>
        db.all<{ folder: string }>("SELECT folder FROM bot WHERE project_id = ?", projectId)[0]
          ?.folder ?? null,
    );

  const identity = makeIdentity(upstream, {
    folderOf,
    trusted,
    covered: (threadId) =>
      look<ReadonlyMap<string, string>>(new Map(), (db) => {
        const rows = db.all<{ item: string; sha: string }>(
          "SELECT item, sha FROM covered WHERE thread_id = ?",
          threadId,
        );
        return new Map(rows.map((row) => [row.item, row.sha]));
      }),
  });

  const limits = makeLimits(upstream, { query, look, trusted });

  let lastProblem = "";
  // Not before T3 has put its own runs in order after a start.
  yield* upstream.ready.pipe(
    Effect.andThen(
      limits.tick.pipe(
        Effect.catchCause((cause) =>
          // The same problem every 15 seconds would fill the log.
          Effect.suspend(() => {
            const words = String(Cause.squash(cause));
            if (words === lastProblem) return Effect.void;
            lastProblem = words;
            return Effect.logWarning("peeps could not check its bots", { cause });
          }),
        ),
        Effect.repeat(Schedule.spaced(TICK)),
      ),
    ),
    Effect.catchCause(() => Effect.void),
    Effect.forkScoped,
  );

  /** The owner's clicks, one at a time: each one checks what it is about and then writes. */
  const clicks = yield* Semaphore.make(1);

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
    const all = yield* Effect.filter(
      (yield* upstream.projects).filter((project) => isBotProject(project, upstream.baseDir)),
      (project) => Effect.map(identity.standing(project), (standing) => standing === "ok"),
      { concurrency: 4 },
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

  /** Agents choose titles, so a bot's name is only given for a chat that is that bot's. */
  const sender = Effect.fn("Peeps.sender")(function* (from: Foreign["from"]) {
    const nobody = { bot: null, name: null };
    switch (from.kind) {
      case "chat": {
        const thread = yield* upstream.thread(from.threadId);
        if (thread === null || thread.deletedAt !== null) return nobody;
        // Agents start chats in a bot's project too, with any title.
        const verdict = yield* identity.threadVerdict(thread.id, { subagent: false });
        return {
          bot: verdict.ok ? oneLine(verdict.project.title, 60) : null,
          name: oneLine(thread.title, 120),
        };
      }
      case "schedule": {
        const task = yield* upstream.task(from.taskId);
        return task === null ? nobody : { bot: null, name: oneLine(task.title, 120) };
      }
      default:
        return nobody;
    }
  });

  /** Null when the thread isn't one this can be asked about. */
  const chatQuestion = Effect.fn("Peeps.chatQuestion")(function* (
    project: Upstream.Project,
    threadId: ThreadId,
  ) {
    const thread = yield* upstream.thread(threadId);
    // `bot.json` names a bot's main chat, and the bot can write that file.
    if (thread === null || thread.projectId !== project.id) return null;
    const verdict = yield* identity.threadVerdict(threadId, { subagent: false });
    const found = verdict.ok ? yield* identity.foreign(thread) : [];
    const items = yield* Effect.forEach(found.slice(0, MAX_FOREIGN), (issue) =>
      Effect.map(sender(issue.from), (who) => ({
        key: issue.key,
        why: issue.why,
        at: !(issue.at > 0) ? null : DateTime.formatIso(DateTime.makeUnsafe(issue.at)),
        from: issue.from.kind,
        ...who,
        text: issue.text,
      })),
    );
    const working =
      (yield* upstream.activeRunId(threadId)) !== null ||
      (yield* upstream.hasBackgroundWork(threadId));
    const question: ChatQuestion = {
      items,
      digest: sha(canonical(found.map((issue) => [issue.key, issue.sha]))),
      blocked: !verdict.ok
        ? "not-the-bot"
        : found.length > MAX_FOREIGN
          ? "too-many"
          : found.some((issue) => issue.text === null)
            ? "cannot-be-shown"
            : working
              ? "working"
              : null,
      why: verdict.ok ? null : verdict.why,
    };
    return { question, found };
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
      const turn = yield* identity.chatVerdict(verdict.thread);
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
    limits,

    /** What the owner sees before they agree to what others wrote into a chat. Never writes. */
    chatQuestion,

    /**
     * The owner agrees to exactly what they were shown, by its content. Whatever comes later, or
     * changes, is foreign again.
     */
    coverChat: (project: Upstream.Project, threadId: ThreadId, digest: string) =>
      clicks.withPermits(1)(
        Effect.gen(function* () {
          const asked = yield* chatQuestion(project, threadId);
          if (asked === null) return "not-the-bot" satisfies CoverResult;
          if (asked.question.blocked !== null) return "blocked" satisfies CoverResult;
          if (asked.question.digest !== digest || asked.found.length === 0) {
            return "changed" satisfies CoverResult;
          }
          const at = yield* now;
          yield* query((db) =>
            db.together(() => {
              for (const issue of asked.found) {
                db.run(
                  `INSERT OR REPLACE INTO covered (thread_id, item, sha, project_id, at)
                   VALUES (?, ?, ?, ?, ?)`,
                  threadId,
                  issue.key,
                  issue.sha,
                  project.id,
                  at,
                );
              }
              Audit.record(
                db,
                {
                  projectId: project.id,
                  threadId,
                  kind: "chat.covered",
                  result: "ok",
                  target: String(asked.found.length),
                  digest,
                  onceKey: `covered:${threadId}:${digest}:${at}`,
                },
                at,
              );
            }),
          );
          return "ok" satisfies CoverResult;
        }),
      ),

    /** "Yes, this is my bot": the folder it has now, which the owner was shown. */
    confirmBot: (project: Upstream.Project, seen: { folder: string; known: string | null }) =>
      clicks.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* upstream.project(project.id);
          if (current === null || !isBotProject(current, upstream.baseDir)) {
            return "not-a-bot" satisfies ConfirmResult;
          }
          const folder = botFolderName(current.workspaceRoot, upstream.baseDir)!;
          if (folder !== seen.folder || (yield* folderOf(project.id)) !== seen.known) {
            return "changed" satisfies ConfirmResult;
          }
          const at = yield* now;
          const taken = (yield* upstream.projects).some(
            (other) =>
              other.id !== project.id &&
              isBotProject(other, upstream.baseDir) &&
              botFolderName(other.workspaceRoot, upstream.baseDir) === folder,
          );
          if (taken) return "taken" satisfies ConfirmResult;
          return yield* query((db) =>
            db.together(() => {
              db.run(
                `INSERT INTO bot (project_id, folder, created_at) VALUES (?, ?, ?)
                 ON CONFLICT (project_id) DO UPDATE SET folder = excluded.folder`,
                project.id,
                folder,
                at,
              );
              Audit.record(
                db,
                {
                  projectId: project.id,
                  threadId: null,
                  kind: "bot.confirmed",
                  result: seen.known === null ? "new" : "moved",
                  onceKey: `confirmed:${project.id}:${at}`,
                },
                at,
              );
              return "ok" satisfies ConfirmResult;
            }),
          );
        }),
      ),

    /** The owner agrees to a schedule as they were shown it. */
    trustSchedule: (taskId: string, seen: ScheduleTerms) =>
      clicks.withPermits(1)(
        Effect.gen(function* () {
          const task = yield* upstream.task(taskId);
          if (task === null) return "gone" satisfies TrustResult;
          const terms = termsOf(task);
          if (!sameTerms(terms, seen)) return "changed" satisfies TrustResult;
          if (!canBeTrusted(terms)) return "cannot" satisfies TrustResult;
          const time = yield* DateTime.now;
          const at = DateTime.formatIso(time);
          const before = yield* trusted(taskId);
          yield* query((db) =>
            db.together(() => {
              if (before !== undefined && !sameTerms(before.terms, terms)) {
                db.run(
                  `INSERT INTO confirmed_before (task_id, project_id, terms, until)
                   VALUES (?, ?, ?, ?)`,
                  taskId,
                  before.terms.projectId,
                  canonical(before.terms),
                  DateTime.toEpochMillis(time),
                );
                db.run(
                  `DELETE FROM confirmed_before WHERE task_id = ? AND id NOT IN
                     (SELECT id FROM confirmed_before WHERE task_id = ? ORDER BY id DESC LIMIT ?)`,
                  taskId,
                  taskId,
                  MAX_EARLIER,
                );
              }
              db.run(
                `INSERT OR REPLACE INTO confirmed_schedule
                   (task_id, project_id, terms, confirmed_at)
                 VALUES (?, ?, ?, ?)`,
                taskId,
                task.projectId,
                canonical(terms),
                at,
              );
              Audit.record(
                db,
                {
                  projectId: task.projectId,
                  threadId: task.threadId,
                  kind: "schedule.trusted",
                  result: "ok",
                  target: oneLine(task.title, 120),
                  digest: sha(canonical(terms)),
                  onceKey: `trusted:${taskId}:${at}`,
                },
                at,
              );
            }),
          );
          return "ok" satisfies TrustResult;
        }),
      ),

    schedulesOf: Effect.fn("Peeps.schedulesOf")(function* (project: Upstream.Project) {
      const all = yield* upstream.tasks;
      const own = all.filter((task) => task.projectId === project.id);
      return yield* Effect.forEach(own, (task) =>
        Effect.map(trusted(task.id), (before): ScheduleState => {
          const terms = termsOf(task);
          return {
            taskId: task.id,
            terms,
            state:
              before === undefined
                ? "not-confirmed"
                : sameTerms(before.terms, terms)
                  ? "confirmed"
                  : "changed",
            canBeTrusted: canBeTrusted(terms),
          };
        }),
      );
    }),

    /** Also one that is paused but left the bots folder: its owner must be able to resume it. */
    botOrPaused: Effect.fn("Peeps.botOrPaused")(function* (projectId: string) {
      const project = yield* upstream.project(projectId as ProjectId);
      if (project === null || project.deleted) return null;
      if (isBotProject(project, upstream.baseDir)) return project;
      return (yield* limits.isPaused(project.id)) ? project : null;
    }),

    /** The owner's permissions for a bot. Its folder is written down with them if it is surely theirs. */
    setPermissions: Effect.fn("Peeps.setPermissions")(function* (
      project: Upstream.Project,
      wanted: { readonly preset: Preset } | { readonly text: string },
      seen: string | null,
    ) {
      const result =
        "preset" in wanted
          ? yield* limits.setPreset(project.id, wanted.preset, seen)
          : yield* limits.setPolicyText(project.id, wanted.text, seen);
      if (result.result === "ok" && (yield* identity.standing(project)) === "ok") {
        yield* notice(project);
      }
      return result;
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
      const chats: readonly BotChat[] = yield* Effect.forEach(
        ids,
        (threadId) =>
          Effect.gen(function* () {
            const verdict = yield* identity.threadVerdict(threadId, { subagent: false });
            if (!verdict.ok) return { threadId, counts: false, why: verdict.why, canAsk: false };
            const found = yield* identity.foreign(verdict.thread);
            const hidden = found.find((issue) => issue.text === null);
            return {
              threadId,
              counts: found.length === 0,
              why: hidden?.why ?? found.at(-1)?.why ?? null,
              canAsk: found.length > 0,
            };
          }).pipe(
            Effect.catchCause(() =>
              Effect.succeed({
                threadId,
                counts: false,
                why: "unreadable" as Refusal,
                canAsk: false,
              }),
            ),
          ),
        { concurrency: 4 },
      );
      const standing = yield* identity.standing(project);
      return {
        counts: standing === "ok",
        why: standing === "ok" ? null : standing,
        folder: botFolderName(project.workspaceRoot, upstream.baseDir) ?? "",
        path: project.workspaceRoot,
        knownFolder: yield* folderOf(project.id),
        chats,
      } satisfies BotIdentity;
    }),

    activityOf: Effect.fn("Peeps.activityOf")(function* (
      project: Upstream.Project,
      options: { readonly before: number | null; readonly limit: number },
    ) {
      const page = yield* look({ items: [], next: null } as ReturnType<typeof Audit.page>, (db) =>
        Audit.page(db, project.id, options),
      );
      const standing: BotStanding = yield* identity.standing(project);
      return { ...page, counts: standing === "ok", why: standing === "ok" ? null : standing };
    }),
  };
});

export class PeepsRuntime extends Context.Service<PeepsRuntime, Effect.Success<typeof make>>()(
  "t3/peeps/runtime/PeepsRuntime",
) {}

export const layer = Layer.effect(PeepsRuntime, make).pipe(Layer.provide(Upstream.layer));
