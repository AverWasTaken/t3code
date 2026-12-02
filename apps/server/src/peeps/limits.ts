import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import { oneLine } from "./about.ts";
import * as Audit from "./audit.ts";
import { isBotProject } from "./botFolder.ts";
import { makeCause, type StartSource } from "./cause.ts";
import type { PeepsDatabase, PeepsDatabaseError } from "./database.ts";
import {
  DEFAULT_TURNS_A_DAY,
  isAbove,
  parsePolicy,
  policyText,
  PRESETS,
  type Policy,
  type Preset,
} from "./policy.ts";
import { sameTerms, termsOf, type TrustedSchedule } from "./trustedSchedule.ts";
import type {
  NewMessage,
  PeepsUpstream,
  Project,
  Task,
  Thread,
  UpstreamReadError,
  WorkingRun,
} from "./upstream.ts";

const DAY_MS = 24 * 60 * 60_000;
/** How long a counted turn is remembered: longer than it counts, so it is never counted twice. */
const KEEP_MS = 2 * DAY_MS;
/** Messages are read again for this long, since T3 may store one a moment late. */
const OVERLAP_MS = 60_000;
const MAX_TRIES = 3;

export type PauseReason = "limit" | "owner" | "all";

export interface Pause {
  readonly state: "active" | "resuming";
  readonly reason: PauseReason;
  readonly count: number | null;
  readonly at: string;
}

export interface PausedSchedule {
  readonly taskId: string;
  readonly title: string;
  /** `on` when the pause began, so Resume switches it on again; `new` since; `left` off by the owner. */
  readonly was: "on" | "new" | "left";
}

export interface BotStanding {
  readonly policy: Policy | null;
  /** To notice that somebody else changed it meanwhile. */
  readonly policyAt: string | null;
  readonly text: string;
  readonly pause: Pause | null;
  /** While paused: what is off because of it. After Resume: what could not be switched on again. */
  readonly schedules: readonly (PausedSchedule & { readonly missed: boolean })[];
  readonly turns: {
    readonly today: number;
    readonly limit: number;
    readonly from: readonly {
      readonly source: StartSource;
      readonly name: string | null;
      readonly count: number;
    }[];
  };
}

export interface BotSummary {
  readonly projectId: string;
  readonly title: string;
  /** Paused, but its folder is somewhere else now, so no page of its own shows it. */
  readonly outside: boolean;
  readonly preset: Policy["preset"] | null;
  readonly mode: string | null;
  readonly paused: Pause | null;
}

export type PolicyResult =
  | { readonly result: "ok" | "changed" }
  | {
      readonly result: "bad";
      readonly line: number;
      readonly problem: string;
      readonly name: string;
    };

interface LimitStore {
  readonly query: <A>(read: (db: PeepsDatabase) => A) => Effect.Effect<A, PeepsDatabaseError>;
  /** Never makes the file. */
  readonly look: <A>(
    nothing: A,
    read: (db: PeepsDatabase) => A,
  ) => Effect.Effect<A, PeepsDatabaseError>;
  readonly trusted: (
    taskId: string,
  ) => Effect.Effect<TrustedSchedule | undefined, PeepsDatabaseError>;
}

type Reads = PeepsDatabaseError | UpstreamReadError;

interface PolicyRow {
  readonly preset: Policy["preset"];
  readonly mode: Policy["mode"];
  readonly messages: Policy["messages"];
  readonly schedules: Policy["schedules"];
  readonly turnsADay: number;
  readonly updatedAt: string;
}

const policyOf = (db: PeepsDatabase, projectId: string): PolicyRow | undefined =>
  db.all<PolicyRow>(
    `SELECT preset, mode, messages, schedules, turns_a_day AS "turnsADay", updated_at AS "updatedAt"
     FROM bot_policy WHERE project_id = ?`,
    projectId,
  )[0];

const pauseOf = (db: PeepsDatabase, projectId: string): Pause | null =>
  db.all<Pause>(
    "SELECT state, reason, count, at FROM bot_pause WHERE project_id = ?",
    projectId,
  )[0] ?? null;

const pausedSchedules = (db: PeepsDatabase, projectId: string): readonly PausedSchedule[] =>
  db.all<PausedSchedule>(
    `SELECT task_id AS "taskId", title, was FROM paused_schedule
     WHERE project_id = ? ORDER BY title, task_id`,
    projectId,
  );

const countSince = (db: PeepsDatabase, projectId: string, now: number) => {
  const from = db.all<{ at: number }>(
    "SELECT at FROM counted_from WHERE project_id = ?",
    projectId,
  )[0]?.at;
  // A clock that was ahead at Resume must not stop the counting until then.
  return Math.max(now - DAY_MS, from === undefined || from > now ? 0 : from);
};

const turnsToday = (db: PeepsDatabase, projectId: string, now: number) =>
  db.all<{ n: number }>(
    "SELECT count(*) AS n FROM start WHERE project_id = ? AND at > ? AND at <= ?",
    projectId,
    countSince(db, projectId, now),
    now,
  )[0]?.n ?? 0;

/** What the owner lets bots do by themselves, what they did, and stopping them. */
export function makeLimits(upstream: PeepsUpstream["Service"], store: LimitStore) {
  // Anew for each step, so what it read is never older than that.
  let cause = makeCause(upstream);
  const { query, look } = store;
  const clock = Effect.map(DateTime.now, (now) => ({
    now,
    ms: DateTime.toEpochMillis(now),
    iso: DateTime.formatIso(now),
  }));

  const logged = (what: string) => (error: UpstreamReadError) =>
    Effect.logWarning(`peeps could not ${what}`, { cause: error });

  let recorded = 0;
  const audit = (
    db: PeepsDatabase,
    at: string,
    entry: Omit<Audit.AuditEntry, "onceKey"> & { readonly onceKey?: string },
  ) => {
    recorded += 1;
    Audit.record(
      db,
      { ...entry, onceKey: entry.onceKey ?? `${entry.kind}:${entry.projectId}:${at}:${recorded}` },
      at,
    );
  };

  const summaryOf = (
    bot: Project,
    policy: PolicyRow | undefined,
    pause: Pause | undefined,
  ): BotSummary => ({
    projectId: bot.id,
    title: oneLine(bot.title, 60),
    outside: !isBotProject(bot, upstream.baseDir),
    preset: policy?.preset ?? null,
    mode: policy?.mode ?? null,
    paused: pause ?? null,
  });

  /** One step at a time: the clock's, and the owner's clicks. */
  const turn = Semaphore.makeUnsafe(1);

  /**
   * In the bots folder, or known from there: a bot that is pointed elsewhere or archived keeps
   * running in T3, so it stays counted and paused. Not asked whether it is confirmed.
   */
  const watched = Effect.fn("Peeps.watched")(function* () {
    const known = new Set(
      yield* look<readonly string[]>([], (db) =>
        db
          .all<{ id: string }>(
            `SELECT project_id AS id FROM bot UNION SELECT project_id FROM bot_policy
             UNION SELECT project_id FROM bot_pause`,
          )
          .map((row) => row.id),
      ),
    );
    return (yield* upstream.projects).filter(
      (project) =>
        !project.deleted && (known.has(project.id) || isBotProject(project, upstream.baseDir)),
    );
  });

  let readUntil: number | null = null;
  const seen = new Map<string, number>();

  /** New turns nobody typed, into Peeps' own table, so a deleted thread takes none of them back. */
  const count = Effect.fn("Peeps.count")(function* (bots: readonly Project[]) {
    const { ms } = yield* clock;
    const ids: ReadonlySet<string> = new Set(bots.map((bot) => bot.id));
    let missed = false;
    const since = DateTime.formatIso(
      // A clock that was put back would otherwise read nothing until it gets there again.
      DateTime.makeUnsafe(readUntil === null ? ms - DAY_MS : Math.min(readUntil, ms) - OVERLAP_MS),
    );
    const threads = yield* upstream.threadsTouched(
      bots.map((bot) => bot.id),
      since,
    );
    const found =
      threads.length === 0
        ? []
        : (yield* upstream.newMessages(threads, since)).filter(
            (message) => !seen.has(message.id) && Number.isFinite(message.at),
          );
    if (found.length > 0) {
      const stored = yield* look<ReadonlySet<string>>(new Set(), (db) => {
        const rows = db.all<{ id: string }>(
          "SELECT message_id AS id FROM start WHERE at > ?",
          ms - KEEP_MS,
        );
        return new Set(rows.map((row) => row.id));
      });
      const byThread = Map.groupBy(
        found.filter((message) => !stored.has(message.id)),
        (message) => message.threadId,
      );
      for (const id of stored) seen.set(id, ms);
      const names = new Map((yield* upstream.tasks).map((task) => [task.id as string, task.title]));
      const countThread = Effect.fn("Peeps.countThread")(function* (
        threadId: ThreadId,
        messages: readonly NewMessage[],
      ) {
        const thread = yield* upstream.thread(threadId);
        if (thread === null) return;
        const dates = new Map(messages.map((message) => [message.id, message.at]));
        const rows = yield* upstream.messagesById(
          threadId,
          messages.map((message) => message.id),
        );
        for (const message of rows) {
          const run =
            message.runId === null ? undefined : yield* cause.runOf(threadId, message.runId);
          if (run === undefined) continue;
          const source = yield* cause.countsAs(thread, message, run);
          if (source !== null) {
            const sender = yield* cause.sentBy(message, ids);
            const name =
              message.scheduledTaskId === undefined
                ? undefined
                : names.get(message.scheduledTaskId);
            yield* query((db) =>
              db.run(
                `INSERT INTO start (message_id, project_id, thread_id, source, source_name, at)
                 VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
                message.id,
                sender ?? thread.projectId,
                threadId,
                source,
                name === undefined ? null : oneLine(name, 120),
                Math.min(dates.get(message.id) ?? ms, ms),
              ),
            );
          }
          seen.set(message.id, ms);
        }
      });
      for (const [threadId, messages] of byThread) {
        // One chat that can't be read must not turn the limits off for the others. It is tried again.
        yield* countThread(threadId, messages).pipe(
          Effect.catchTags({
            PeepsUpstreamReadError: (error) => {
              missed = true;
              return logged("count a chat")(error);
            },
          }),
        );
      }
    }
    for (const [id, at] of seen) if (ms - at > 2 * OVERLAP_MS + DAY_MS) seen.delete(id);
    if (!missed || readUntil === null) readUntil = missed ? ms - DAY_MS : ms;
    readUntil = Math.max(readUntil, ms - DAY_MS);
    yield* look(0, (db) => db.run("DELETE FROM start WHERE at < ?", ms - KEEP_MS));
  });

  const tasksOf = Effect.fn("Peeps.tasksOf")(function* (projectId: ProjectId) {
    const own: Task[] = [];
    for (const task of yield* upstream.tasks) {
      const inBot =
        task.projectId === projectId ||
        (task.threadId !== null &&
          (yield* upstream.thread(task.threadId).pipe(
            Effect.catchTags({
              PeepsUpstreamReadError: (error) => Effect.as(logged("read a chat")(error), null),
            }),
          ))?.projectId === projectId);
      if (inBot) own.push(task);
    }
    return own;
  });

  /** What is on now is what the pause switches off and Resume switches on: fixed once, here. */
  const pauseNow = Effect.fn("Peeps.pauseNow")(function* (
    projectId: ProjectId,
    reason: PauseReason,
    turns: number | null,
  ) {
    const on = (yield* tasksOf(projectId)).filter((task) => task.enabled);
    const { iso } = yield* clock;
    const paused = yield* query((db) =>
      db.together(() => {
        const before = pauseOf(db, projectId);
        if (before?.state === "active") return false;
        db.run(
          `INSERT OR REPLACE INTO bot_pause (project_id, state, reason, count, at)
           VALUES (?, 'active', ?, ?, ?)`,
          projectId,
          reason,
          turns,
          iso,
        );
        // What an earlier Resume could not switch on is off by now because the owner left it so.
        if (before === null) {
          db.run("UPDATE paused_schedule SET was = 'left' WHERE project_id = ?", projectId);
        }
        for (const task of on) {
          db.run(
            `INSERT INTO paused_schedule (project_id, task_id, title, was) VALUES (?, ?, ?, 'on')
             ON CONFLICT (project_id, task_id) DO UPDATE SET was = 'on'`,
            projectId,
            task.id,
            oneLine(task.title, 120),
          );
        }
        audit(db, iso, { projectId, threadId: null, kind: "bot.paused", result: reason });
        return true;
      }),
    );
    if (paused) yield* switchOff(projectId);
    return paused;
  });

  /** Everything of a paused bot that is on, whoever switched it on. */
  const switchOff = Effect.fn("Peeps.switchOff")(function* (projectId: ProjectId) {
    for (const task of yield* tasksOf(projectId)) {
      if (!task.enabled) continue;
      const { iso } = yield* clock;
      const added = yield* query((db) =>
        db.run(
          `INSERT INTO paused_schedule (project_id, task_id, title, was) VALUES (?, ?, ?, 'new')
           ON CONFLICT DO NOTHING`,
          projectId,
          task.id,
          oneLine(task.title, 120),
        ),
      );
      if (added > 0) {
        yield* query((db) =>
          audit(db, iso, {
            projectId,
            threadId: null,
            kind: "schedule.off",
            result: "paused",
            target: oneLine(task.title, 120),
          }),
        );
      }
      yield* upstream.switchTask(task.id, false).pipe(
        Effect.catchTags({
          PeepsUpstreamReadError: (error) =>
            Effect.logWarning("peeps could not switch a schedule off", { cause: error }),
        }),
      );
    }
  });

  const isConfirmed = Effect.fn("Peeps.isConfirmed")(function* (task: Task, since: string) {
    const trusted = yield* store.trusted(task.id);
    return (
      trusted !== undefined &&
      sameTerms(trusted.terms, termsOf(task)) &&
      Date.parse(trusted.confirmedAt) >= Date.parse(since)
    );
  });

  /** Switches back on what the pause switched off, and only that. Goes on after a crash. */
  const finishResume = Effect.fn("Peeps.finishResume")(function* (projectId: ProjectId) {
    const tasks = new Map((yield* upstream.tasks).map((task) => [task.id as string, task]));
    const { ms, iso } = yield* clock;
    const pause = yield* query((db) => pauseOf(db, projectId));
    if (pause === null) return;
    for (const row of yield* query((db) => pausedSchedules(db, projectId))) {
      const task = tasks.get(row.taskId);
      const wanted =
        row.was === "on" || // Made or confirmed by the owner while it was paused.
        (row.was === "new" && task !== undefined && (yield* isConfirmed(task, pause.at)));
      const switched = (to: boolean) =>
        upstream
          .switchTask(row.taskId, to)
          .pipe(
            Effect.as(true),
            Effect.catchTags({ PeepsUpstreamReadError: () => Effect.succeed(false) }),
          );
      let done = task === undefined || row.was === "left";
      if (task !== undefined && wanted) done = task.enabled || (yield* switched(true));
      // Switching it off a moment ago failed. Not wanted on, so once more, and listed if it fails again.
      if (task?.enabled === true && !wanted && !(yield* switched(false))) done = false;
      // What T3 refuses, such as a reminder whose time has passed, stays listed as still off.
      if (done) {
        yield* query((db) =>
          db.run(
            "DELETE FROM paused_schedule WHERE project_id = ? AND task_id = ?",
            projectId,
            row.taskId,
          ),
        );
      }
    }
    yield* query((db) =>
      db.together(() => {
        db.run("DELETE FROM bot_pause WHERE project_id = ? AND state = 'resuming'", projectId);
        db.run("INSERT OR REPLACE INTO counted_from (project_id, at) VALUES (?, ?)", projectId, ms);
        audit(db, iso, { projectId, threadId: null, kind: "bot.resumed", result: "ok" });
      }),
    );
  });

  const resumeNow = Effect.fn("Peeps.resumeNow")(function* (projectId: ProjectId) {
    const pause = yield* look(null, (db) => pauseOf(db, projectId));
    if (pause === null) return false;
    // Whatever was switched on since the last step, so that only the list decides.
    if (pause.state === "active") yield* switchOff(projectId);
    yield* query((db) =>
      db.run("UPDATE bot_pause SET state = 'resuming' WHERE project_id = ?", projectId),
    );
    yield* finishResume(projectId);
    return true;
  });

  const tries = new Map<string, number>();

  const stop = Effect.fn("Peeps.stop")(function* (
    run: WorkingRun,
    why: "paused" | "sender-paused" | "above-highest",
    reason: string,
  ) {
    if (tries.size > 1_000) tries.clear();
    const before = tries.get(run.id) ?? 0;
    if (before > MAX_TRIES) return;
    tries.set(run.id, before + 1);
    const { iso } = yield* clock;
    const note = (kind: Audit.AuditKind, result: string) =>
      query((db) =>
        audit(db, iso, {
          projectId: run.projectId,
          threadId: run.threadId,
          kind,
          result,
          onceKey: `${kind}:${run.id}:${result}`,
        }),
      );
    if (before === MAX_TRIES) {
      yield* Effect.logWarning("peeps could not stop a turn", { run: run.id });
      return yield* note("run.stopped", "failed");
    }
    const stopped = yield* upstream.stopRun(run, `peeps:stop:${run.id}:${before}`, reason).pipe(
      Effect.catchTags({
        PeepsUpstreamReadError: (error) =>
          Effect.logWarning("peeps could not stop a turn", { cause: error }).pipe(Effect.as(false)),
      }),
    );
    if (!stopped) return;
    // T3 can't be told "unless the owner writes": if they did in that moment, at least say so.
    const late = yield* hasOwner(run);
    yield* note(run.queued ? "message.dropped" : "run.stopped", late ? "owner-wrote" : why);
  });

  const hasOwner = Effect.fn("Peeps.hasOwner")(function* (run: WorkingRun) {
    const row = yield* upstream.run(run.threadId, run.id);
    if (row === undefined) return true;
    for (const message of yield* upstream.runMessages(run.threadId, run.id)) {
      if (yield* cause.isOwners(message, row)) return true;
    }
    return false;
  });

  /** Judges one run that works or waits. Null: leave it alone. */
  const whyStop = Effect.fn("Peeps.whyStop")(function* (
    run: WorkingRun,
    paused: ReadonlySet<string>,
    highest: Policy["mode"] | null,
    bots: ReadonlySet<string>,
  ) {
    const row = yield* upstream.run(run.threadId, run.id);
    const thread: Thread | null = yield* upstream.thread(run.threadId);
    if (row === undefined || thread === null) return null;
    const messages = yield* upstream.runMessages(run.threadId, run.id);
    // Nothing that says where it came from: not for us to stop.
    if (messages.length === 0) return null;
    for (const message of messages) if (yield* cause.isOwners(message, row)) return null;
    if (run.queued) {
      // The chat's own results and T3's notices stay in the queue: taking one out loses a result.
      const mail = messages.every(
        (message) =>
          message.notification === undefined &&
          message.delegatedCompletion === undefined &&
          message.idleCompaction === undefined,
      );
      if (!mail) return null;
    }
    if (yield* cause.ownerBehind(thread, row)) return null;
    // Who started it. Others may have steered a line in, which makes it none of theirs.
    const first = messages.toSorted(
      (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
    )[0]!;
    const from = yield* cause.sentBy(first, bots);
    if (from !== null && from !== run.projectId && paused.has(from)) {
      const own = yield* upstream.userMessages(run.threadId);
      const since = DateTime.toEpochMillis(row.requestedAt);
      for (const message of own) {
        if (DateTime.toEpochMillis(message.createdAt) < since) continue;
        if (yield* cause.isOwners(message, row)) return null;
      }
      return "sender-paused" as const;
    }
    if (paused.has(run.projectId)) return "paused" as const;
    if (highest === null || run.queued) return null;
    const started = yield* upstream.activeModes(run.threadId, row);
    const mode = started?.runtimeMode ?? thread.runtimeMode;
    return isAbove(mode, highest) ? ("above-highest" as const) : null;
  });

  const REASONS = {
    paused: "Stopped because this bot is paused in Peeps",
    "sender-paused": "Stopped because the bot that started it is paused in Peeps",
    "above-highest": "Stopped because it ran above the highest permissions you set for this bot",
  } as const;

  const enforce = Effect.fn("Peeps.enforce")(function* (bots: readonly Project[]) {
    // What was read for counting misses the turn the owner typed since, and a helper of that turn
    // would be stopped.
    cause = makeCause(upstream);
    const { pauses, policies } = yield* look(
      {
        pauses: [] as readonly { id: string; state: string }[],
        policies: [] as readonly { id: string; mode: Policy["mode"]; schedules: string }[],
      },
      (db) => ({
        pauses: db.all<{ id: string; state: string }>(
          "SELECT project_id AS id, state FROM bot_pause",
        ),
        policies: db.all<{ id: string; mode: Policy["mode"]; schedules: string }>(
          "SELECT project_id AS id, mode, schedules FROM bot_policy",
        ),
      }),
    );
    if (pauses.length === 0 && policies.length === 0) return;
    const byId = new Map(bots.map((bot) => [bot.id as string, bot]));
    for (const { id, state } of pauses) {
      if (!byId.has(id)) continue;
      yield* state === "resuming" ? finishResume(id as ProjectId) : switchOff(id as ProjectId);
    }
    for (const { id, schedules } of policies) {
      if (schedules !== "confirmed" || !byId.has(id)) continue;
      yield* switchOffUnconfirmed(id as ProjectId);
    }
    const paused = new Set(
      pauses.filter((pause) => pause.state === "active").map((pause) => pause.id),
    );
    const highest = new Map(policies.map((policy) => [policy.id, policy.mode]));
    const ids = new Set(byId.keys());
    for (const run of yield* upstream.workingRuns(bots.map((bot) => bot.id))) {
      if (run.queued && paused.size === 0) continue;
      const mode = highest.get(run.projectId) ?? null;
      if (paused.size === 0 && (mode === null || mode === "full-access")) continue;
      yield* Effect.gen(function* () {
        const why = yield* whyStop(run, paused, mode, ids);
        if (why !== null) yield* stop(run, why, REASONS[why]);
      }).pipe(Effect.catchTags({ PeepsUpstreamReadError: logged("judge a turn") }));
    }
  });

  const switchOffUnconfirmed = Effect.fn("Peeps.switchOffUnconfirmed")(function* (
    projectId: ProjectId,
  ) {
    for (const task of yield* tasksOf(projectId)) {
      if (!task.enabled || (yield* isConfirmed(task, "1970-01-01"))) continue;
      const { iso } = yield* clock;
      const off = yield* upstream.switchTask(task.id, false).pipe(
        Effect.as(true),
        Effect.catchTags({
          PeepsUpstreamReadError: (error) =>
            Effect.as(logged("switch a schedule off")(error), false),
        }),
      );
      if (!off) continue;
      yield* query((db) =>
        audit(db, iso, {
          projectId,
          threadId: task.threadId,
          kind: "schedule.off",
          result: "not-confirmed",
          target: oneLine(task.title, 120),
        }),
      );
    }
  });

  /** Counts, pauses, then stops. A server without bots does one look for a folder and a file. */
  const tick = Effect.fn("Peeps.tick")(function* () {
    cause = makeCause(upstream);
    if (!(yield* upstream.hasBotsFolder) && !(yield* look(false, () => true))) return;
    const bots = yield* watched();
    if (bots.length === 0) return;
    yield* count(bots);
    const { ms } = yield* clock;
    for (const bot of bots) {
      const over = yield* look<number | null>(null, (db) => {
        if (pauseOf(db, bot.id) !== null) return null;
        const turns = turnsToday(db, bot.id, ms);
        return turns > (policyOf(db, bot.id)?.turnsADay ?? DEFAULT_TURNS_A_DAY) ? turns : null;
      });
      if (over !== null) yield* pauseNow(bot.id, "limit", over);
    }
    yield* enforce(bots);
  });

  const setPolicy = (
    projectId: ProjectId,
    policy: Policy,
    seen: string | null,
  ): Effect.Effect<PolicyResult, Reads> =>
    turn.withPermits(1)(
      Effect.gen(function* () {
        const { iso, ms } = yield* clock;
        return yield* query((db) =>
          db.together((): PolicyResult => {
            const before = policyOf(db, projectId);
            if ((before?.updatedAt ?? null) !== seen) return { result: "changed" };
            db.run(
              `INSERT OR REPLACE INTO bot_policy
                 (project_id, preset, mode, messages, schedules, turns_a_day, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              projectId,
              policy.preset,
              policy.mode,
              policy.messages,
              policy.schedules,
              policy.turnsADay,
              // Never the same twice, so a save can't be mistaken for another one.
              before !== undefined && Date.parse(before.updatedAt) >= ms
                ? DateTime.formatIso(DateTime.makeUnsafe(Date.parse(before.updatedAt) + 1))
                : iso,
            );
            audit(db, iso, {
              projectId,
              threadId: null,
              kind: "policy.set",
              result: policy.preset,
              target: policyText(policy).trim().replaceAll("\n", ", "),
            });
            return { result: "ok" };
          }),
        );
      }),
    );

  return {
    /** Also what a test calls. */
    tick: turn.withPermits(1)(tick()),

    setPreset: (projectId: ProjectId, preset: Preset, seen: string | null) =>
      setPolicy(projectId, PRESETS[preset], seen),

    setPolicyText: (projectId: ProjectId, text: string, seen: string | null) => {
      const parsed = parsePolicy(text);
      return parsed.ok
        ? setPolicy(projectId, parsed.policy, seen)
        : Effect.succeed<PolicyResult>({
            result: "bad",
            line: parsed.line,
            problem: parsed.problem,
            name: parsed.name,
          });
    },

    pause: (projectId: ProjectId) =>
      turn.withPermits(1)(
        pauseNow(projectId, "owner", null).pipe(
          Effect.tap(() => Effect.flatMap(watched(), enforce)),
        ),
      ),

    resume: (projectId: ProjectId) => turn.withPermits(1)(resumeNow(projectId)),

    /** Every bot of this machine, also ones it doesn't know yet. */
    pauseAll: turn.withPermits(1)(
      Effect.gen(function* () {
        const bots = yield* watched();
        for (const bot of bots) yield* pauseNow(bot.id, "all", null);
        yield* enforce(bots);
        return bots.length;
      }),
    ),

    /** Only what "Pause all" paused: a bot the owner or a limit paused stays paused. */
    resumeAll: turn.withPermits(1)(
      Effect.gen(function* () {
        const ids = yield* look<readonly string[]>([], (db) =>
          db
            .all<{ id: string }>("SELECT project_id AS id FROM bot_pause WHERE reason = 'all'")
            .map((row) => row.id),
        );
        for (const id of ids) yield* resumeNow(id as ProjectId);
        return ids.length;
      }),
    ),

    /** The owner keeps a schedule off, whatever Resume does with the others, or takes that back. */
    leaveOff: (projectId: ProjectId, taskId: string, off: boolean) =>
      turn.withPermits(1)(
        query((db) =>
          pauseOf(db, projectId) === null
            ? off &&
              db.run(
                "DELETE FROM paused_schedule WHERE project_id = ? AND task_id = ?",
                projectId,
                taskId,
              )
            : db.run(
                "UPDATE paused_schedule SET was = ? WHERE project_id = ? AND task_id = ? AND was = ?",
                off ? "left" : "on",
                projectId,
                taskId,
                off ? "on" : "left",
              ),
        ),
      ),

    isPaused: (projectId: string) => look(false, (db) => pauseOf(db, projectId) !== null),

    policyOf: (projectId: string) => look(undefined, (db) => policyOf(db, projectId)),

    standing: Effect.fn("Peeps.standing")(function* (project: Project) {
      const { ms, now } = yield* clock;
      const tasks = new Map((yield* upstream.tasks).map((task) => [task.id as string, task]));
      return yield* look<BotStanding>(
        {
          policy: null,
          policyAt: null,
          text: policyText(PRESETS.normal),
          pause: null,
          schedules: [],
          turns: { today: 0, limit: DEFAULT_TURNS_A_DAY, from: [] },
        },
        (db) => {
          const row = policyOf(db, project.id);
          const policy: Policy | null = row ?? null;
          return {
            policy,
            policyAt: row?.updatedAt ?? null,
            text: policyText(policy ?? PRESETS.normal),
            pause: pauseOf(db, project.id),
            schedules: pausedSchedules(db, project.id).flatMap((entry) => {
              const task = tasks.get(entry.taskId);
              if (task === undefined || task.enabled) return [];
              const missed =
                task.schedule.type === "once" &&
                Date.parse(task.schedule.runAt) <= DateTime.toEpochMillis(now);
              return [{ ...entry, title: oneLine(task.title, 120), missed }];
            }),
            turns: {
              today: turnsToday(db, project.id, ms),
              limit: policy?.turnsADay ?? DEFAULT_TURNS_A_DAY,
              from: db.all<{ source: StartSource; name: string | null; count: number }>(
                `SELECT source, source_name AS name, count(*) AS count FROM start
                 WHERE project_id = ? AND at > ? AND at <= ?
                 GROUP BY source, source_name ORDER BY count DESC LIMIT 10`,
                project.id,
                countSince(db, project.id, ms),
                ms,
              ),
            },
          };
        },
      );
    }),

    summary: Effect.fn("Peeps.summary")(function* () {
      const all = yield* watched();
      const paused = yield* look<ReadonlyMap<string, Pause>>(
        new Map(),
        (db) =>
          new Map(
            all.flatMap((bot) => {
              const pause = pauseOf(db, bot.id);
              return pause === null ? [] : [[bot.id, pause]];
            }),
          ),
      );
      const bots = all.filter((bot) => isBotProject(bot, upstream.baseDir) || paused.has(bot.id));
      return yield* look<readonly BotSummary[]>([], (db) =>
        bots.map((bot) => summaryOf(bot, policyOf(db, bot.id), paused.get(bot.id))),
      ).pipe(
        Effect.map((found) =>
          found.length > 0 ? found : bots.map((bot) => summaryOf(bot, undefined, undefined)),
        ),
      );
    }),

    /** Rows of bots T3 marked as deleted. */
    forget: (db: PeepsDatabase, id: string) => {
      for (const table of ["bot_policy", "bot_pause", "paused_schedule", "start", "counted_from"]) {
        db.run(`DELETE FROM ${table} WHERE project_id = ?`, id);
      }
    },
  };
}
