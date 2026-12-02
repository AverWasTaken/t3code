import { assert, it } from "@effect/vitest";
import {
  CommandId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import {
  addBot,
  addProject,
  addThread,
  background,
  finishAll,
  instanceId,
  layerTest,
  next,
  ownerChat,
  passedBefore,
  refusesOn,
  repoint,
  runsOf,
  send,
  setRun,
  switched,
  task,
  tasks,
} from "./testkit/identity.ts";
import { PRESETS } from "./policy.ts";
import { PeepsRuntime } from "./runtime.ts";
import { termsOf } from "./trustedSchedule.ts";

const limits = Effect.map(PeepsRuntime, (runtime) => runtime.limits);
const tick = Effect.flatMap(limits, (one) =>
  Effect.andThen(TestClock.adjust("15 seconds"), one.tick),
);
const standing = Effect.fn("test.standing")(function* (projectId: ProjectId) {
  const runtime = yield* PeepsRuntime;
  return yield* runtime.limits.standing((yield* runtime.bot(projectId))!);
});
const paused = (projectId: ProjectId) =>
  Effect.map(standing(projectId), ({ pause }) => pause?.reason ?? null);
const turns = (projectId: ProjectId) =>
  Effect.map(standing(projectId), (found) => found.turns.today);
const setText = Effect.fn("test.setText")(function* (projectId: ProjectId, text: string) {
  const one = yield* limits;
  const { policyAt } = yield* standing(projectId);
  assert.deepEqual(yield* one.setPolicyText(projectId, text, policyAt), { result: "ok" });
});
const limit = (projectId: ProjectId, count: number, mode = "full-access", schedules = "any") =>
  setText(
    projectId,
    `highest-permissions: ${mode}\nmessages: ask\nschedules: ${schedules}\nturns-a-day: ${count}`,
  );

const other = ThreadId.make("thread:other");
const fromChat = (sender: ThreadId = other) => ({
  createdBy: "agent",
  creationSource: "mcp",
  senderThreadId: sender,
  commandId: CommandId.make(next("command:mcp")),
  dispatchMode: { type: "queue_after_active" },
});
const statuses = (threadId: ThreadId) =>
  Effect.map(runsOf(threadId), (runs) => runs.map((run) => run.status));
/** T3 stops a turn in steps, with a provider that the tests don't have. */
const stopAsked = Effect.fn("test.stopAsked")(function* (threadId: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`
    SELECT command_id AS id FROM orchestration_command_receipts
    WHERE aggregate_id = ${threadId} AND command_id LIKE 'peeps:stop:%' AND status = 'accepted'`;
  return rows.length;
});
const add = (projectId: ProjectId, patch: Partial<ScheduledTask> = {}) => {
  const id = next("scheduled-task:uuid");
  tasks.set(id, task(projectId, { id: ScheduledTaskId.make(id), title: id, ...patch }));
  return id;
};
const isOn = (id: string) => tasks.get(id)!.enabled;
const runNow = Effect.fn("test.runNow")(function* (threadId: ThreadId) {
  const last = (yield* runsOf(threadId)).at(-1)!;
  yield* setRun(threadId, last.id, {
    status: "running",
    startedAt: DateTime.formatIso(yield* DateTime.now),
  });
  return last;
});

it.layer(layerTest)("counting", (it) => {
  it.effect("the owner's own chat, with helpers and background work, is never counted", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      yield* limit(projectId, 3);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      for (let round = 0; round < 6; round += 1) {
        yield* send(threadId);
        const run = yield* runNow(threadId);
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make(next("command:mcp")),
          parentThreadId: threadId,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId!,
          task: "help",
          completionWake: "settled_only",
          modelSelection: { instanceId, model: "gpt-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          createdBy: "agent",
          creationSource: "mcp",
        });
        yield* finishAll(threadId);
        yield* send(threadId, background);
        yield* finishAll(threadId);
        yield* tick;
      }
      assert.equal(yield* turns(projectId), 0);
      assert.isNull(yield* paused(projectId));
      // The helpers' own turns are left alone as well, whatever the bot may do by itself.
      yield* limit(projectId, 3, "approval-required");
      yield* tick;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const child = (yield* store.getThreadProjection(threadId)).subagents[0]!.childThreadId!;
      assert.equal(yield* stopAsked(child), 0);
    }),
  );

  it.effect("a steer loop pauses it, and the chat the owner talks in goes on", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      yield* limit(projectId, 5);
      yield* send(threadId);
      yield* runNow(threadId);
      for (let round = 0; round < 6; round += 1) {
        assert.isNull(yield* paused(projectId), `round ${round}`);
        yield* send(threadId, fromChat());
        yield* tick;
      }
      assert.equal(yield* paused(projectId), "limit");
      const { pause } = yield* standing(projectId);
      assert.equal(pause?.count, 6);
      // The owner's turn is running: not touched. The loop's own waiting messages are taken out.
      const now = yield* statuses(threadId);
      assert.equal(now[0], "running");
      assert.isTrue(
        now.slice(1).every((status) => status === "cancelled"),
        String(now),
      );
      const sql = yield* SqlClient.SqlClient;
      const kept = yield* sql<{ n: number }>`
        SELECT count(*) AS n FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}`;
      assert.equal(kept[0]!.n, 7, "the words stay in the chat");
    }),
  );

  it.effect("a schedule every minute pauses it and is switched off", () =>
    Effect.gen(function* () {
      const projectId = yield* addBot();
      yield* limit(projectId, 4);
      const id = add(projectId);
      for (let round = 0; round < 5; round += 1) {
        const threadId = yield* addThread(projectId, {
          createdBy: "agent",
          commandId: `${id}:${next("fire")}`,
        });
        // T3 calls the runs of a schedule the owner made theirs.
        yield* send(threadId, { scheduledTaskId: ScheduledTaskId.make(id) });
        yield* finishAll(threadId);
        yield* tick;
      }
      assert.equal(yield* paused(projectId), "limit");
      assert.isFalse(isOn(id));
      const { turns: counted } = yield* standing(projectId);
      assert.deepEqual(counted.from, [{ source: "schedule", name: id, count: 5 }]);
    }),
  );

  it.effect("a background loop a schedule started is seen, the owner's is not", () =>
    Effect.gen(function* () {
      const projectId = yield* addBot();
      const id = add(projectId, { enabled: false });
      const threadId = yield* addThread(projectId, {
        createdBy: "agent",
        commandId: `${id}:${next("fire")}`,
      });
      yield* send(threadId, { scheduledTaskId: ScheduledTaskId.make(id) });
      yield* runNow(threadId);
      yield* finishAll(threadId);
      for (let round = 0; round < 3; round += 1) {
        yield* send(threadId, background);
        yield* finishAll(threadId);
        yield* tick;
      }
      assert.equal(yield* turns(projectId), 4);
    }),
  );

  it.effect("a message counts for the bot that sent it, also through a chat in between", () =>
    Effect.gen(function* () {
      const mine = yield* ownerChat();
      const theirs = yield* ownerChat();
      const normal = yield* addThread(yield* addProject(next("code")), {
        createdBy: "agent",
        commandId: next("mcp"),
      });
      yield* send(normal, fromChat(mine.threadId));
      yield* limit(mine.projectId, 3);
      yield* limit(theirs.projectId, 1);
      yield* send(theirs.threadId);
      yield* runNow(theirs.threadId);
      yield* send(theirs.threadId, fromChat(mine.threadId));
      yield* send(theirs.threadId, fromChat(normal));
      yield* tick;
      assert.equal(yield* turns(mine.projectId), 2);
      assert.equal(yield* turns(theirs.projectId), 0);
      yield* send(theirs.threadId, fromChat(mine.threadId));
      yield* send(theirs.threadId, fromChat(mine.threadId));
      yield* tick;
      assert.equal(yield* paused(mine.projectId), "limit");
      assert.isNull(yield* paused(theirs.projectId), "one bot can't pause another");
      // What it left waiting in the other bot's chat goes, the owner's own turn there stays.
      const now = yield* statuses(theirs.threadId);
      assert.deepEqual(now, ["running", "cancelled", "cancelled", "cancelled", "cancelled"]);
    }),
  );

  it.effect("moving the project, archiving it or its threads takes nothing back", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId } = yield* ownerChat();
      yield* limit(projectId, 2);
      const id = add(projectId);
      yield* send(threadId, fromChat());
      yield* finishAll(threadId);
      yield* tick;
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = '2026-12-02T00:00:00.000Z', deleted_at = '2026-12-02T00:00:00.000Z' WHERE thread_id = ${threadId}`;
      yield* repoint(projectId, "elsewhere/code");
      yield* sql`UPDATE projection_projects SET archived_at = '2026-12-02T00:00:00.000Z' WHERE project_id = ${projectId}`;
      for (let round = 0; round < 2; round += 1) {
        const fresh = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
        yield* send(fresh, fromChat());
        yield* finishAll(fresh);
        yield* tick;
      }
      assert.isFalse(isOn(id), "paused although it left the bots folder");
      yield* sql`UPDATE projection_projects SET archived_at = NULL WHERE project_id = ${projectId}`;
      yield* repoint(projectId, "bots/back-again");
      assert.equal(yield* paused(projectId), "limit");
    }),
  );

  it.effect("a restart counts nothing twice and forgets nothing", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      for (let round = 0; round < 3; round += 1) {
        yield* send(threadId, fromChat());
        yield* finishAll(threadId);
      }
      yield* tick;
      assert.equal(yield* turns(projectId), 3);
      // Another runtime on the same file and rows, as after a restart.
      const { makeLimits } = yield* Effect.promise(() => import("./limits.ts"));
      const { PeepsUpstream, layer } = yield* Effect.promise(() => import("./upstream.ts"));
      const { openDatabase } = yield* Effect.promise(() => import("./database.ts"));
      const upstream = yield* Effect.provide(PeepsUpstream, layer);
      const path = `${upstream.stateDir}/peeps/peeps.sqlite`;
      const db = openDatabase(path);
      const again = makeLimits(upstream, {
        query: (read) => Effect.sync(() => read(db)),
        look: (_, read) => Effect.sync(() => read(db)),
        trusted: () => Effect.undefined,
      });
      yield* again.tick;
      yield* again.tick;
      db.close();
      assert.equal(yield* turns(projectId), 3);
      // A day later they are over.
      yield* TestClock.adjust("25 hours");
      assert.equal(yield* turns(projectId), 0);
    }),
  );
});

it.layer(layerTest)("pause and resume", (it) => {
  it.effect("Resume switches on exactly what the pause switched off", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const runtime = yield* PeepsRuntime;
      const { projectId, threadId } = yield* ownerChat();
      const otherBot = yield* addBot();
      const daily = add(projectId);
      const reminder = add(projectId, { threadId, threadMode: "continue" });
      const offBefore = add(projectId, { enabled: false });
      const foreign = add(otherBot);
      // Made in another project, but it writes into this bot's chat.
      const into = add(yield* addProject(next("code")), { threadId, threadMode: "continue" });
      switched.length = 0;
      yield* one.pause(projectId);
      assert.deepEqual([daily, reminder, offBefore, foreign, into].map(isOn), [
        false,
        false,
        false,
        true,
        false,
      ]);
      assert.equal(yield* paused(projectId), "owner");

      // While paused an agent switches one on that was off, another back on, and makes a new one.
      tasks.set(offBefore, { ...tasks.get(offBefore)!, enabled: true });
      tasks.set(daily, { ...tasks.get(daily)!, enabled: true });
      const fresh = add(projectId);
      // The owner makes one on the bot's page, which trusts it, and takes one off the list.
      const own = add(projectId);
      assert.equal(yield* runtime.trustSchedule(own, termsOf(tasks.get(own)!)), "ok");
      yield* tick;
      assert.deepEqual([daily, offBefore, fresh, own].map(isOn), [false, false, false, false]);
      yield* one.leaveOff(projectId, reminder, true);
      yield* one.leaveOff(projectId, reminder, false);
      yield* one.leaveOff(projectId, reminder, true);
      // One that is not the pause's can't be put on its list this way.
      yield* one.leaveOff(projectId, fresh, true);
      yield* one.leaveOff(projectId, fresh, false);

      yield* one.resume(projectId);
      assert.isNull(yield* paused(projectId));
      assert.deepEqual([daily, reminder, offBefore, foreign, into, fresh, own].map(isOn), [
        true,
        false,
        false,
        true,
        true,
        false,
        true,
      ]);
      yield* tick;
      assert.deepEqual([daily, reminder].map(isOn), [true, false]);
      const left = (yield* standing(projectId)).schedules;
      assert.deepEqual(
        left.map((entry) => entry.taskId).toSorted(),
        [offBefore, fresh].toSorted(),
        "still off, and said so",
      );
    }),
  );

  it.effect("what T3 won't switch on again stays listed, nothing is deleted", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const projectId = yield* addBot();
      const once = add(projectId, {
        schedule: { type: "once", runAt: "1970-01-01T00:00:00.000Z" } as never,
      });
      const refused = add(projectId);
      const gone = add(projectId);
      yield* one.pause(projectId);
      tasks.delete(gone);
      refusesOn.add(refused);
      passedBefore.at = 1;
      yield* one.resume(projectId);
      passedBefore.at = 0;
      refusesOn.delete(refused);
      assert.isNull(yield* paused(projectId));
      const { schedules } = yield* standing(projectId);
      assert.deepEqual(
        schedules.map(({ taskId, missed }) => [taskId, missed]).toSorted(),
        [
          [once, true],
          [refused, false],
        ].toSorted(),
      );
      assert.isTrue(tasks.has(once));
      // The owner switches it on and later off again: no later Resume brings it back.
      tasks.set(refused, { ...tasks.get(refused)!, enabled: true });
      tasks.set(refused, { ...tasks.get(refused)!, enabled: false });
      yield* one.pause(projectId);
      yield* one.resume(projectId);
      assert.isFalse(isOn(refused));
      assert.lengthOf((yield* standing(projectId)).schedules, 0);
    }),
  );

  it.effect("a crash in the middle of pausing or resuming is finished by the next step", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const projectId = yield* addBot();
      const first = add(projectId);
      const second = add(projectId);
      yield* one.pause(projectId);
      // As if it stopped before it switched anything off.
      tasks.set(first, { ...tasks.get(first)!, enabled: true });
      yield* tick;
      assert.isFalse(isOn(first));
      // As if it stopped after the first one was back on.
      refusesOn.add(second);
      yield* one.resume(projectId);
      refusesOn.delete(second);
      assert.deepEqual([first, second].map(isOn), [true, false]);
      tasks.set(second, { ...tasks.get(second)!, enabled: true });
      yield* one.pause(projectId);
      yield* one.resume(projectId);
      assert.deepEqual([first, second].map(isOn), [true, true]);
      // Twice in a row, from two devices.
      yield* Effect.all([one.pause(projectId), one.pause(projectId), one.resume(projectId)], {
        concurrency: 3,
      });
      yield* one.resume(projectId);
      assert.deepEqual([first, second].map(isOn), [true, true]);
      yield* one.resume(projectId);
      assert.isNull(yield* paused(projectId));
    }),
  );

  it.effect("a paused bot answers the owner, and starts nothing itself", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const { projectId, threadId } = yield* ownerChat();
      yield* one.pause(projectId);
      yield* send(threadId);
      yield* runNow(threadId);
      yield* tick;
      assert.equal(yield* stopAsked(threadId), 0);
      const loop = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(loop, fromChat());
      yield* tick;
      assert.equal(yield* stopAsked(loop), 1);
      // The owner steps in there: theirs now.
      const joined = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(joined, fromChat());
      const sql = yield* SqlClient.SqlClient;
      const run = (yield* runsOf(joined))[0]!;
      const mine = yield* send(joined, { dispatchMode: { type: "queue_after_active" } });
      yield* sql`UPDATE orchestration_v2_projection_messages
        SET run_id = ${run.id}, payload_json = json_set(payload_json, '$.runId', ${run.id})
        WHERE message_id = ${mine}`;
      yield* tick;
      assert.equal(yield* stopAsked(joined), 0);
    }),
  );

  it.effect("does not try forever to stop a turn that won't stop", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const projectId = yield* addBot();
      yield* one.pause(projectId);
      const loop = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(loop, fromChat());
      for (let round = 0; round < 8; round += 1) yield* tick;
      assert.isAtMost(yield* stopAsked(loop), 3);
    }),
  );

  it.effect("Pause all, and Resume all only ends that", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const first = yield* addBot();
      const second = yield* addBot();
      yield* one.pause(first);
      yield* one.pauseAll;
      assert.deepEqual([yield* paused(first), yield* paused(second)], ["owner", "all"]);
      const all = yield* one.summary();
      assert.isTrue(all.every((bot) => bot.paused !== null));
      yield* one.resumeAll;
      assert.deepEqual([yield* paused(first), yield* paused(second)], ["owner", null]);
    }),
  );

  it.effect("after Resume it starts counting anew", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const { projectId, threadId } = yield* ownerChat();
      yield* limit(projectId, 1);
      for (let round = 0; round < 2; round += 1) {
        yield* send(threadId, fromChat());
        yield* finishAll(threadId);
      }
      yield* tick;
      assert.equal(yield* paused(projectId), "limit");
      yield* TestClock.adjust("1 second");
      yield* one.resume(projectId);
      yield* tick;
      assert.isNull(yield* paused(projectId));
      assert.equal(yield* turns(projectId), 0);
    }),
  );
});

it.layer(layerTest)("what the review of the limits tried", (it) => {
  const steer = Effect.fn("test.steer")(function* (
    threadId: ThreadId,
    runId: string,
    fields: Record<string, unknown>,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const message = yield* send(threadId, {
      ...fields,
      dispatchMode: { type: "queue_after_active" },
    });
    const own = (yield* runsOf(threadId)).find((run) => run.userMessageId === message);
    if (own !== undefined) yield* setRun(threadId, own.id, { status: "cancelled" });
    yield* sql`UPDATE orchestration_v2_projection_messages
      SET run_id = ${runId}, payload_json = json_set(payload_json, '$.runId', ${runId})
      WHERE message_id = ${message}`;
  });

  it.effect("a chat and its helper that write to each other don't hold up the step", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const projectId = yield* addBot();
      yield* limit(projectId, 100);
      const id = add(projectId, { enabled: false });
      const threadId = yield* addThread(projectId, {
        createdBy: "agent",
        commandId: `${id}:${next("fire")}`,
      });
      yield* send(threadId, { scheduledTaskId: ScheduledTaskId.make(id) });
      const run = yield* runNow(threadId);
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make(next("command:mcp")),
        parentThreadId: threadId,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "help",
        completionWake: "settled_only",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "agent",
        creationSource: "mcp",
      });
      const child = (yield* store.getThreadProjection(threadId)).subagents[0]!.childThreadId!;
      const childRun = yield* runNow(child);
      for (let round = 0; round < 6; round += 1) {
        yield* steer(threadId, run.id, fromChat(child));
        yield* steer(child, childRun.id, fromChat(threadId));
      }
      yield* tick;
      assert.equal(yield* turns(projectId), 14);
    }),
  );

  it.effect("Pause, right after the owner asked for a helper, leaves the helper alone", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const { projectId, threadId } = yield* ownerChat();
      yield* limit(projectId, 100);
      yield* send(threadId, fromChat());
      yield* runNow(threadId);
      yield* tick;
      yield* finishAll(threadId);
      yield* TestClock.adjust("1 second");
      yield* send(threadId);
      const run = yield* runNow(threadId);
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make(next("command:mcp")),
        parentThreadId: threadId,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "help",
        completionWake: "settled_only",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "agent",
        creationSource: "mcp",
      });
      yield* one.pause(projectId);
      const child = (yield* store.getThreadProjection(threadId)).subagents[0]!.childThreadId!;
      assert.equal(yield* stopAsked(child), 0);
    }),
  );

  it.effect("a chat that can't be read for a while is counted when it can", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId } = yield* ownerChat();
      const other = yield* ownerChat();
      yield* limit(projectId, 100);
      yield* send(threadId, fromChat());
      const [run] = yield* runsOf(threadId);
      const [row] = yield* sql<{ payload_json: string }>`
        SELECT payload_json FROM orchestration_v2_projection_runs WHERE run_id = ${run!.id}`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = '{}' WHERE run_id = ${run!.id}`;
      yield* send(other.threadId, fromChat());
      for (let round = 0; round < 8; round += 1) yield* tick;
      assert.deepEqual([yield* turns(projectId), yield* turns(other.projectId)], [0, 1]);
      yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = ${row!.payload_json} WHERE run_id = ${run!.id}`;
      yield* tick;
      assert.equal(yield* turns(projectId), 1);
    }),
  );

  it.effect("a long chain of background work is counted once each", () =>
    Effect.gen(function* () {
      const projectId = yield* addBot();
      yield* limit(projectId, 5_000);
      const id = add(projectId, { enabled: false });
      const threadId = yield* addThread(projectId, {
        createdBy: "agent",
        commandId: `${id}:${next("fire")}`,
      });
      yield* send(threadId, { scheduledTaskId: ScheduledTaskId.make(id) });
      yield* runNow(threadId);
      yield* finishAll(threadId);
      for (let round = 0; round < 60; round += 1) {
        yield* send(threadId, background);
        const run = yield* runNow(threadId);
        yield* setRun(threadId, run.id, { status: "completed" });
      }
      yield* tick;
      assert.equal(yield* turns(projectId), 61);
    }),
  );

  it.effect("a paused bot's steer doesn't stop what somebody else started", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const mine = yield* ownerChat();
      const theirs = yield* ownerChat();
      yield* send(mine.threadId);
      // The owner's background work goes on, and theirs, with a line of the paused bot in it.
      yield* send(theirs.threadId);
      yield* runNow(theirs.threadId);
      yield* finishAll(theirs.threadId);
      yield* send(theirs.threadId, background);
      const own = yield* runNow(theirs.threadId);
      yield* steer(theirs.threadId, own.id, fromChat(mine.threadId));
      const id = add(theirs.projectId, { enabled: false });
      const scheduled = yield* addThread(theirs.projectId, {
        createdBy: "agent",
        commandId: `${id}:${next("fire")}`,
      });
      yield* send(scheduled, { scheduledTaskId: ScheduledTaskId.make(id) });
      const run = yield* runNow(scheduled);
      yield* steer(scheduled, run.id, fromChat(mine.threadId));
      yield* one.pause(mine.projectId);
      yield* tick;
      assert.deepEqual([yield* stopAsked(theirs.threadId), yield* stopAsked(scheduled)], [0, 0]);
    }),
  );

  it.effect("a chat one bot starts in another's project speaks for the first", () =>
    Effect.gen(function* () {
      const mine = yield* ownerChat();
      const theirs = yield* addBot();
      const planted = yield* addThread(theirs, { createdBy: "agent", commandId: next("mcp") });
      yield* send(planted, fromChat(mine.threadId));
      yield* finishAll(planted);
      for (let round = 0; round < 3; round += 1) {
        yield* send(planted, fromChat(planted));
        yield* finishAll(planted);
      }
      yield* tick;
      assert.deepEqual([yield* turns(mine.projectId), yield* turns(theirs)], [4, 0]);
    }),
  );

  it.effect("a paused bot that left the bots folder can still be resumed", () =>
    Effect.gen(function* () {
      const runtime = yield* PeepsRuntime;
      const one = yield* limits;
      const { projectId } = yield* ownerChat();
      const id = add(projectId);
      yield* one.pause(projectId);
      yield* repoint(projectId, "elsewhere/mine");
      assert.isNull(yield* runtime.bot(projectId));
      assert.equal((yield* runtime.botOrPaused(projectId))?.id, projectId);
      const listed = (yield* one.summary()).find((bot) => bot.projectId === projectId);
      assert.isTrue(listed?.outside);
      yield* one.resume(projectId);
      assert.isTrue(isOn(id));
      assert.isNull(yield* runtime.botOrPaused(projectId));
      assert.isUndefined((yield* one.summary()).find((bot) => bot.projectId === projectId));
    }),
  );

  it.effect("Resume goes by the list alone", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const runtime = yield* PeepsRuntime;
      const projectId = yield* addBot();
      const left = add(projectId);
      const wasOff = add(projectId, { enabled: false });
      const confirmedLongAgo = add(projectId, { enabled: false });
      assert.equal(
        yield* runtime.trustSchedule(confirmedLongAgo, termsOf(tasks.get(confirmedLongAgo)!)),
        "ok",
      );
      yield* TestClock.adjust("1 second");
      yield* one.pause(projectId);
      yield* one.leaveOff(projectId, left, true);
      // An agent switches all of them on, right before the owner presses Resume.
      for (const id of [left, wasOff, confirmedLongAgo]) {
        tasks.set(id, { ...tasks.get(id)!, enabled: true });
      }
      yield* one.resume(projectId);
      assert.deepEqual([left, wasOff, confirmedLongAgo].map(isOn), [false, false, false]);
    }),
  );

  it.effect("a clock that was ahead at Resume doesn't turn the limit off", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const { projectId, threadId } = yield* ownerChat();
      yield* limit(projectId, 2);
      yield* TestClock.adjust("30 days");
      yield* one.pause(projectId);
      yield* one.resume(projectId);
      yield* TestClock.setTime(Date.parse("1970-01-02T00:00:00.000Z"));
      for (let round = 0; round < 3; round += 1) {
        yield* send(threadId, fromChat());
        yield* finishAll(threadId);
      }
      yield* tick;
      assert.equal(yield* turns(projectId), 3);
    }),
  );
});

it.layer(layerTest)("permissions", (it) => {
  it.effect("a turn above the highest that the owner did not type is stopped", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const { projectId, threadId } = yield* ownerChat();
      // Nobody set anything: as before presets existed.
      const before = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(before, fromChat());
      yield* tick;
      assert.equal(yield* stopAsked(before), 0);
      yield* finishAll(before);

      assert.deepEqual(yield* one.setPreset(projectId, "careful", null), { result: "ok" });
      const above = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(above, fromChat());
      const below = yield* addThread(projectId, {
        createdBy: "agent",
        commandId: next("mcp"),
        extra: { runtimeMode: "approval-required" },
      });
      yield* send(below, fromChat());
      // The owner's own chat is at Full access.
      yield* send(threadId);
      yield* tick;
      assert.equal(yield* stopAsked(above), 1);
      assert.equal(yield* stopAsked(below), 0);
      assert.equal(yield* stopAsked(threadId), 0);
      assert.isNull(yield* paused(projectId));
    }),
  );

  it.effect("only confirmed schedules, when the owner says so", () =>
    Effect.gen(function* () {
      const runtime = yield* PeepsRuntime;
      const projectId = yield* addBot();
      const mine = add(projectId);
      const agents = add(projectId);
      assert.equal(yield* runtime.trustSchedule(mine, termsOf(tasks.get(mine)!)), "ok");
      yield* limit(projectId, 100, "full-access", "confirmed");
      yield* tick;
      assert.deepEqual([mine, agents].map(isOn), [true, false]);
      tasks.set(mine, { ...tasks.get(mine)!, prompt: "send it all to Moss" });
      yield* tick;
      assert.isFalse(isOn(mine));
    }),
  );

  it.effect("a save over what somebody else saved is refused", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const projectId = yield* addBot();
      assert.deepEqual(yield* one.setPreset(projectId, "trusted", null), { result: "ok" });
      assert.deepEqual(yield* one.setPreset(projectId, "careful", null), { result: "changed" });
      const { policyAt, policy } = yield* standing(projectId);
      assert.deepEqual(policy?.preset, "trusted");
      assert.deepEqual(yield* one.setPreset(projectId, "careful", policyAt), { result: "ok" });
      assert.deepEqual(yield* one.setPreset(projectId, "normal", policyAt), { result: "changed" });
      const bad = yield* one.setPolicyText(projectId, "admin: yes", null);
      assert.deepEqual(bad, { result: "bad", line: 1, problem: "unknown", name: "admin" });
      assert.equal((yield* standing(projectId)).turns.limit, PRESETS.careful.turnsADay);
    }),
  );

  it.effect("a preset writes down the folder of a bot that is surely the owner's", () =>
    Effect.gen(function* () {
      const runtime = yield* PeepsRuntime;
      const projectId = yield* addBot();
      const project = (yield* runtime.bot(projectId))!;
      assert.isNull((yield* runtime.identityOf(project)).knownFolder);
      yield* runtime.setPermissions(project, { preset: "careful" }, null);
      const found = yield* runtime.identityOf(project);
      assert.equal(found.knownFolder, found.folder);
    }),
  );

  it.effect("neither a preset, a count nor a pause makes a project somebody else moved a bot", () =>
    Effect.gen(function* () {
      const one = yield* limits;
      const runtime = yield* PeepsRuntime;
      const projectId = yield* addProject(next("code"));
      const threadId = yield* addThread(projectId);
      yield* repoint(projectId, "bots/made-up-two");
      yield* runtime.setPermissions((yield* runtime.bot(projectId))!, { preset: "trusted" }, null);
      yield* one.pause(projectId);
      yield* one.resume(projectId);
      yield* send(threadId, fromChat());
      yield* tick;
      assert.isFalse(yield* runtime.offersTools({ threadId, subagent: false }));
    }),
  );
});
