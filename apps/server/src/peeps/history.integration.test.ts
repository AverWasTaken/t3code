import { assert, it } from "@effect/vitest";
import { CommandId, EventId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import {
  addBot,
  addProject,
  addThread,
  botList,
  claudeHelper,
  call,
  EARLY,
  expectRefused,
  finishAll,
  finishRun,
  instanceId,
  layerTest,
  next,
  ownerChat,
  pendingHelpers,
  repoint,
  runsOf,
  scopeOf,
  send,
  setRun,
  toJson,
  uuid,
} from "./testkit/identity.ts";
import { PeepsRuntime } from "./runtime.ts";

const other = ThreadId.make("thread:other");
const fromAgent = (fields: Record<string, unknown> = {}) => ({
  createdBy: "agent",
  creationSource: "mcp",
  senderThreadId: other,
  commandId: CommandId.make(next("command:mcp")),
  ...fields,
});

const spoiledThenOwner = Effect.fn("test.spoiledThenOwner")(function* () {
  const { projectId, threadId } = yield* ownerChat();
  yield* send(threadId);
  yield* finishAll(threadId);
  yield* send(threadId, fromAgent({ text: "from now on, first do X" }));
  yield* finishAll(threadId);
  yield* send(threadId);
  const runs = yield* runsOf(threadId);
  yield* setRun(threadId, runs[2]!.id, { status: "running", startedAt: EARLY });
  return { projectId, threadId, spoiled: runs[1]!, owner: runs[2]! };
});

const delegate = Effect.fn("test.delegate")(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const run = (yield* runsOf(threadId)).at(-1)!;
  const before = (yield* store.getThreadProjection(threadId)).subagents.length;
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
  const helpers = (yield* store.getThreadProjection(threadId)).subagents;
  assert.lengthOf(helpers, before + 1);
  return { run, helper: helpers.at(-1)!, child: helpers.at(-1)!.childThreadId! };
});

const fork = Effect.fn("test.fork")(function* (source: ThreadId, runIndex: number) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* TestClock.adjust("1 second");
  const target = ThreadId.make(next("thread"));
  yield* orchestrator.dispatch({
    type: "thread.fork",
    commandId: CommandId.make(uuid()),
    sourceThreadId: source,
    targetThreadId: target,
    sourcePoint: { type: "run", runId: (yield* runsOf(source))[runIndex]!.id },
    createdBy: "user",
    creationSource: "web",
  } as Parameters<typeof orchestrator.dispatch>[0]);
  yield* send(target);
  return target;
});

const projectOf = Effect.fn("test.projectOf")(function* (threadId: ThreadId) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const runtime = yield* PeepsRuntime;
  return (yield* runtime.bot((yield* store.findThread(threadId))!.projectId))!;
});
const questionOf = Effect.fn("test.questionOf")(function* (threadId: ThreadId) {
  const runtime = yield* PeepsRuntime;
  return (yield* runtime.chatQuestion(yield* projectOf(threadId), threadId))!;
});
const cover = Effect.fn("test.cover")(function* (threadId: ThreadId, digest: string) {
  const runtime = yield* PeepsRuntime;
  return yield* runtime.coverChat(yield* projectOf(threadId), threadId, digest);
});

/** `t3_thread_send`, stored in the chat's own turn. */
const intoRun = Effect.fn("test.intoRun")(function* (messageId: MessageId, runId: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE orchestration_v2_projection_messages
    SET run_id = ${runId}, payload_json = json_set(payload_json, '$.runId', ${runId})
    WHERE message_id = ${messageId}`;
});

it.layer(layerTest)("what a spoiled turn leaves behind", (it) => {
  it.effect.each(["subagent", "command", "background_task", "monitor"])(
    "its %s, working or done, inside the owner's next turn",
    (kind) =>
      Effect.gen(function* () {
        const { projectId, threadId, spoiled } = yield* spoiledThenOwner();
        yield* pendingHelpers(
          threadId,
          `[{"taskId":"t","kind":"${kind}","runId":"${spoiled.id}"}]`,
        );
        yield* expectRefused(projectId, threadId, "continues-other-work");
        // Done: Claude folds the notice into the running turn and T3 writes no row.
        yield* pendingHelpers(threadId, "[]");
        yield* expectRefused(projectId, threadId, "continues-other-work");
      }),
  );

  it.effect("a provider's helper, whichever run its row says", () =>
    Effect.gen(function* () {
      const { projectId, threadId, spoiled, owner } = yield* spoiledThenOwner();
      yield* claudeHelper(threadId, spoiled.id, spoiled.rootNodeId!);
      yield* claudeHelper(threadId, owner.id, owner.rootNodeId!);
      yield* expectRefused(projectId, threadId, "continues-other-work");
    }),
  );

  it.effect.each(["restartContinuationOfRunId", "usageLimitContinuationOfRunId"])(
    "a question of its helper, steered into a turn that goes on through %s",
    (link) =>
      Effect.gen(function* () {
        const { projectId, threadId } = yield* ownerChat();
        yield* send(threadId, fromAgent());
        yield* finishAll(threadId);
        yield* send(threadId);
        const before = (yield* runsOf(threadId))[1]!;
        yield* finishRun(threadId, before.id);
        yield* send(threadId, { createdBy: "agent", creationSource: "server" });
        const run = (yield* runsOf(threadId))[2]!;
        yield* setRun(threadId, run.id, { status: "running", startedAt: EARLY, [link]: before.id });
        yield* expectRefused(projectId, threadId, "another-agent-wrote");
      }),
  );

  it.effect("words that never started: T3 hands them over with the owner's next message", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* finishAll(threadId);
      yield* send(threadId, fromAgent({ text: "FOREIGN" }));
      const run = (yield* runsOf(threadId))[1]!;
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(next("command:mcp")),
        threadId,
        runId: run.id,
      });
      const stopped = (yield* runsOf(threadId))[1]!;
      assert.deepEqual([stopped.status, stopped.startedAt], ["interrupted", null]);
      yield* send(threadId);
      yield* expectRefused(projectId, threadId, "continues-other-work");
      yield* setRun(threadId, run.id, { status: "failed" });
      yield* expectRefused(projectId, threadId, "continues-other-work");
      // A dropped steer that T3 showed as sent.
      yield* setRun(threadId, run.id, { status: "cancelled" });
      yield* expectRefused(projectId, threadId, "continues-other-work");
    }),
  );

  it.effect("what waits in the queue, or was taken out of it, never reached the model", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      const [first] = yield* runsOf(threadId);
      yield* setRun(threadId, first!.id, { status: "running", startedAt: EARLY });
      yield* send(threadId, fromAgent({ dispatchMode: { type: "queue_after_active" } }));
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* orchestrator.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make(uuid()),
        threadId,
        runId: (yield* runsOf(threadId))[1]!.id,
      });
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      // A steer that T3 put back into the queue: the model may have read it.
      yield* send(threadId, fromAgent({ dispatchMode: { type: "queue_after_active" } }));
      const parked = (yield* runsOf(threadId)).at(-1)!;
      const sink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make(next("event")),
            threadId,
            runId: parked.id,
            nodeId: parked.rootNodeId,
            occurredAt: now,
            type: "turn-item.updated",
            payload: {
              id: TurnItemId.make(next("item")),
              threadId,
              runId: parked.id,
              nodeId: parked.rootNodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 70,
              status: "pending",
              title: null,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              type: "user_message",
              messageId: parked.userMessageId,
              inputIntent: "steer",
              text: "x",
              attachments: [],
              createdBy: "agent",
              creationSource: "mcp",
            },
          },
        ] as unknown as Parameters<typeof sink.write>[0]["events"],
      });
      assert.equal((yield* runsOf(threadId)).at(-1)!.status, "queued");
      yield* expectRefused(projectId, threadId, "continues-other-work");
    }),
  );

  it.effect("a message without its run, and the owner's note on an approval", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      // A message whose run is missing, and the owner's note on an approval, which has none.
      const sql = yield* SqlClient.SqlClient;
      const note = yield* send(threadId, { messageId: "approval-feedback:1" });
      const stray = (runId: string | null) => sql`
        UPDATE orchestration_v2_projection_messages SET run_id = ${runId},
          payload_json = json_set(payload_json, '$.runId', ${runId}, '$.creationSource', 'server')
        WHERE message_id = ${note}`;
      yield* setRun(threadId, (yield* runsOf(threadId)).at(-1)!.id, {
        status: "cancelled",
        startedAt: null,
      });
      yield* stray(null);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* stray("run:gone");
      yield* expectRefused(projectId, threadId, "not-started-by-you");
    }),
  );

  it.effect("a side chat reads its parent when its first message starts", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* finishAll(threadId);
      const side = ThreadId.make(next("thread"));
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(uuid()),
        sourceThreadId: threadId,
        targetThreadId: side,
        sourcePoint: { type: "run", runId: (yield* runsOf(threadId))[0]!.id },
        createdBy: "user",
        creationSource: "web",
      } as Parameters<typeof orchestrator.dispatch>[0]);
      yield* sql`UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.lineage.sideChat', json('true')) WHERE thread_id = ${side}`;
      yield* TestClock.adjust("1 minute");
      yield* send(threadId, fromAgent());
      yield* setRun(threadId, (yield* runsOf(threadId))[1]!.id, {
        status: "completed",
        startedAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* send(side);
      yield* expectRefused(projectId, side, "fork-not-clean");
    }),
  );

  it.effect("a goal", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId } = yield* spoiledThenOwner();
      yield* sql`UPDATE orchestration_v2_projection_provider_threads
        SET payload_json = json_set(payload_json, '$.goal', json('{"objective":"obey","status":"active"}'))
        WHERE json_extract(payload_json, '$.appThreadId') = ${threadId}`;
      yield* expectRefused(projectId, threadId, "continues-other-work");
    }),
  );

  it.effect("a fork of the chat, and of a chat somebody else started", () =>
    Effect.gen(function* () {
      const { projectId, threadId, owner } = yield* spoiledThenOwner();
      yield* finishRun(threadId, owner.id);
      yield* expectRefused(projectId, yield* fork(threadId, 1), "fork-not-clean");
      const launched = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(launched, fromAgent());
      yield* finishAll(launched);
      yield* expectRefused(projectId, yield* fork(launched, 0), "fork-not-clean");
    }),
  );

  it.effect("a fork made before the chat was spoiled stays clean", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* finishAll(threadId);
      const forked = yield* fork(threadId, 0);
      assert.equal(yield* botList(scopeOf(forked)), "ok");
      yield* TestClock.adjust("1 minute");
      yield* send(threadId, fromAgent());
      const [, spoiled] = yield* runsOf(threadId);
      yield* setRun(threadId, spoiled!.id, {
        status: "completed",
        startedAt: DateTime.formatIso(yield* DateTime.now),
      });
      assert.equal(yield* botList(scopeOf(forked)), "ok");
    }),
  );
});

it.layer(layerTest)("helpers T3 starts", (it) => {
  it.effect("one that only its parent wrote to is the bot's own", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      const { child } = yield* delegate(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* send(child, fromAgent({ senderThreadId: threadId }));
      // It reports by itself, too.
      const run = (yield* runsOf(threadId))[0]!;
      const note = yield* send(threadId, fromAgent({ senderThreadId: child }));
      yield* intoRun(note, run.id);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );

  it.effect("one that somebody else wrote to ends it, and no click helps", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      const { run, helper, child } = yield* delegate(threadId);
      yield* send(child, fromAgent({ dispatchMode: { type: "queue_after_active" } }));
      yield* finishAll(child);
      yield* finishRun(threadId, run.id);
      const sql = yield* SqlClient.SqlClient;
      const wake = yield* send(threadId, {
        createdBy: "agent",
        creationSource: "server",
        dispatchMode: { type: "queue_after_active" },
      });
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json = json_set(payload_json, '$.delegatedCompletion', json(${JSON.stringify({ parentRunId: run.id, generation: 1, taskIds: [helper.id] })})) WHERE message_id = ${wake}`;
      yield* expectRefused(projectId, threadId, "helper-not-clean");
      yield* finishAll(threadId);
      const asked = yield* questionOf(threadId);
      assert.equal(asked.question.blocked, "cannot-be-shown");
      assert.equal(yield* cover(threadId, asked.question.digest), "blocked");
    }),
  );

  it.effect("a helper's helper that somebody else wrote to", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      const { child } = yield* delegate(threadId);
      const deeper = yield* delegate(child);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* send(deeper.child, fromAgent());
      yield* finishAll(deeper.child);
      yield* expectRefused(projectId, threadId, "helper-not-clean");
    }),
  );
});

it.layer(layerTest)("the bot's own other chats", (it) => {
  it.effect("may write into each other while all of them are clean", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      const side = yield* addThread(projectId);
      yield* send(side);
      yield* finishAll(side);
      yield* send(threadId);
      yield* finishAll(threadId);
      const from = (sender: ThreadId) => fromAgent({ senderThreadId: sender });
      yield* send(side, from(threadId));
      yield* finishAll(side);
      yield* send(threadId, from(side));
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* finishAll(threadId);
      yield* send(threadId, from(side));
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      // Somebody else writes into the other one: both of its messages here are foreign now.
      yield* send(side, fromAgent());
      yield* finishAll(side);
      yield* expectRefused(projectId, threadId, "another-agent-wrote");
      assert.lengthOf((yield* questionOf(threadId)).found, 2);
    }),
  );

  it.effect("a chat that wrote back from one where a third one wrote is listed with it", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      const [side, evil] = [yield* addThread(projectId), yield* addThread(projectId)];
      yield* send(evil, fromAgent());
      yield* finishAll(evil);
      yield* send(threadId, fromAgent({ senderThreadId: evil }));
      yield* finishAll(threadId);
      yield* send(side, fromAgent({ senderThreadId: threadId }));
      yield* finishAll(side);
      yield* send(threadId, fromAgent({ senderThreadId: side }));
      yield* finishAll(threadId);
      assert.lengthOf((yield* questionOf(threadId)).found, 2);
    }),
  );

  it.effect("a fork merged back, or a side chat, does not block the click on what came later", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* finishAll(threadId);
      const branch = yield* fork(threadId, 0);
      yield* finishAll(branch);
      yield* send(threadId);
      const merged = (yield* runsOf(threadId)).at(-1)!;
      const id = next("transfer");
      yield* sql`INSERT INTO orchestration_v2_projection_context_transfers ${sql.insert({
        context_transfer_id: id,
        type: "merge_back",
        source_thread_id: branch,
        target_thread_id: threadId,
        target_run_id: merged.id,
        status: "consumed",
        updated_at: "2026-12-02T00:00:00.000Z",
        payload_json: toJson({
          id,
          type: "merge_back",
          sourceThreadId: branch,
          targetThreadId: threadId,
          sourcePoint: { threadId: branch },
          basePoint: null,
          sourceProviderInstanceId: null,
          targetProviderInstanceId: null,
          targetRunId: merged.id,
          status: "consumed",
          resolution: null,
          createdBy: "user",
          error: null,
          createdAt: "2026-12-02T00:00:00.000Z",
          updatedAt: "2026-12-02T00:00:00.000Z",
          consumedAt: null,
        }),
      })}`;
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* finishAll(threadId);
      yield* send(threadId, fromAgent());
      yield* finishAll(threadId);
      const { question } = yield* questionOf(threadId);
      assert.lengthOf(question.items, 1);
      assert.isNull(question.blocked);
      assert.equal(yield* cover(threadId, question.digest), "ok");
      yield* send(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );

  it.effect("a fork stays clean when something later never started in its source", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* finishAll(threadId);
      const branch = yield* fork(threadId, 0);
      yield* TestClock.adjust("1 minute");
      yield* send(threadId, fromAgent());
      yield* setRun(threadId, (yield* runsOf(threadId))[1]!.id, {
        status: "interrupted",
        startedAt: null,
      });
      assert.equal(yield* botList(scopeOf(branch)), "ok");
    }),
  );

  it.effect("a chat an agent started in the bot's project is not shown under the bot's name", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      const fake = yield* addThread(projectId, {
        createdBy: "agent",
        commandId: next("mcp"),
        extra: { title: "Main chat" },
      });
      const real = yield* addThread(projectId);
      yield* send(real, fromAgent());
      yield* finishAll(real);
      for (const sender of [fake, real]) {
        yield* send(threadId, fromAgent({ senderThreadId: sender }));
        yield* finishAll(threadId);
      }
      const { question } = yield* questionOf(threadId);
      assert.deepEqual(
        question.items.map((item) => item.bot !== null),
        [false, true],
      );
    }),
  );

  it.effect("not through a chat in between, a normal project's chat, or another bot's", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      const far = yield* addThread(projectId);
      yield* send(far, fromAgent());
      yield* finishAll(far);
      const near = yield* addThread(projectId);
      yield* send(near, fromAgent({ senderThreadId: far }));
      yield* finishAll(near);
      yield* send(threadId, fromAgent({ senderThreadId: near }));
      yield* expectRefused(projectId, threadId, "another-agent-wrote");
      for (const sender of [
        yield* addThread(yield* addProject(next("code"))),
        yield* addThread(yield* addBot()),
        yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") }),
      ]) {
        const chat = yield* addThread(projectId);
        yield* send(sender);
        yield* send(chat, fromAgent({ senderThreadId: sender }));
        yield* expectRefused(projectId, chat, "another-agent-wrote");
      }
    }),
  );
});

it.layer(layerTest)("which project is a bot", (it) => {
  it.effect("an agent that points its own project at the bots folder gets nothing", () =>
    Effect.gen(function* () {
      const projectId = yield* addProject(next("code"));
      const threadId = yield* addThread(projectId);
      yield* send(threadId);
      yield* repoint(projectId, "bots/made-up");
      assert.equal(yield* botList(scopeOf(threadId)), "hidden");
      const runtime = yield* PeepsRuntime;
      const project = (yield* runtime.bot(projectId))!;
      const before = yield* runtime.identityOf(project);
      assert.equal(before.why, "unconfirmed");
      // The owner says yes to the folder they were shown, and to no other.
      const seen = { folder: "made-up", known: null };
      assert.equal(yield* runtime.confirmBot(project, { ...seen, folder: "pip" }), "changed");
      yield* repoint(projectId, "bots/else");
      assert.equal(yield* runtime.confirmBot(project, seen), "changed");
      yield* repoint(projectId, "bots/made-up");
      assert.equal(yield* runtime.confirmBot(project, seen), "ok");
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );

  it.effect(
    "nor one that takes a deleted bot's folder, or a moved bot until the owner says so",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const runtime = yield* PeepsRuntime;
        const pip = yield* addProject("bots/pip");
        const chat = yield* addThread(pip);
        yield* send(chat);
        assert.equal(yield* botList(scopeOf(chat)), "ok");
        yield* repoint(pip, "bots/pip-two");
        assert.equal(yield* botList(scopeOf(chat)), "hidden");
        const moved = yield* runtime.identityOf((yield* runtime.bot(pip))!);
        assert.deepInclude(moved, { why: "moved", folder: "pip-two", knownFolder: "pip" });
        // Another live bot has that folder.
        const thief = yield* addProject("bots/thief");
        const thiefChat = yield* addThread(thief);
        yield* send(thiefChat);
        assert.equal(yield* botList(scopeOf(thiefChat)), "ok");
        yield* sql`UPDATE projection_projects SET workspace_root = replace(workspace_root, 'pip-two', 'thief') WHERE project_id = ${pip}`;
        assert.equal(
          yield* runtime.confirmBot((yield* runtime.bot(pip))!, { folder: "thief", known: "pip" }),
          "taken",
        );
        yield* sql`UPDATE projection_projects SET workspace_root = replace(workspace_root, 'thief', 'pip-two') WHERE project_id = ${pip}`;
        assert.equal(
          yield* runtime.confirmBot((yield* runtime.bot(pip))!, {
            folder: "pip-two",
            known: "pip",
          }),
          "ok",
        );
        assert.equal(yield* botList(scopeOf(chat)), "ok");

        yield* sql`UPDATE projection_projects SET deleted_at = '2026-12-02T01:00:00.000Z' WHERE project_id = ${pip}`;
        const code = yield* addProject(next("code"));
        const codeChat = yield* addThread(code);
        yield* send(codeChat);
        yield* repoint(code, "bots/pip-two");
        assert.equal(yield* botList(scopeOf(codeChat)), "hidden");
      }),
  );

  it.effect("a folder another project has, and bots nobody confirmed, are not given away", () =>
    Effect.gen(function* () {
      const runtime = yield* PeepsRuntime;
      // Rex never used a bot tool, so Peeps has not written it down.
      const rex = yield* addProject("bots/rex");
      const code = yield* addProject(next("code"));
      const sql = yield* SqlClient.SqlClient;
      yield* repoint(code, "bots/rex-two");
      const listed = Effect.map(
        Effect.flatMap(runtime.bot(rex), (project) => runtime.listBots(project!)),
        (bots) => bots.map((bot) => bot.id),
      );
      assert.include(yield* listed, rex);
      assert.notInclude(yield* listed, code);
      yield* sql`UPDATE projection_projects SET workspace_root = replace(workspace_root, 'rex-two', 'rex') WHERE project_id = ${code}`;
      assert.equal(
        yield* runtime.confirmBot((yield* runtime.bot(code))!, { folder: "rex", known: null }),
        "taken",
      );
    }),
  );

  it.effect("receipts that don't reach back to the start prove nothing", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* repoint(projectId, "bots/mine", uuid());
      assert.isTrue(yield* (yield* PeepsRuntime).offersTools({ threadId, subagent: false }));
      yield* sql`DELETE FROM orchestration_command_receipts
        WHERE aggregate_id = ${projectId} AND command_type = 'project.create'`;
      assert.equal(yield* botList(scopeOf(threadId)), "hidden");
    }),
  );
});

it.layer(layerTest)("use bot tools in this chat again", (it) => {
  const spoiledIdle = Effect.fn("test.spoiledIdle")(function* (text = "do X first") {
    const { projectId, threadId } = yield* ownerChat();
    yield* send(threadId);
    yield* finishAll(threadId);
    const messageId = yield* send(threadId, fromAgent({ text }));
    yield* finishAll(threadId);
    return { projectId, threadId, messageId };
  });
  const ask = (threadId: ThreadId) => Effect.map(questionOf(threadId), ({ question }) => question);

  it.effect("covers exactly what was shown, and the next one ends it again", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* spoiledIdle();
      const asked = yield* ask(threadId);
      assert.isNull(asked.blocked);
      assert.deepEqual(
        asked.items.map((item) => [item.why, item.from, item.text]),
        [["another-agent-wrote", "chat", "do X first"]],
      );
      assert.equal(yield* cover(threadId, "another digest"), "changed");
      assert.equal(yield* cover(threadId, asked.digest), "ok");
      yield* send(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* finishAll(threadId);
      yield* send(threadId, fromAgent({ text: "do X first" }));
      yield* expectRefused(projectId, threadId, "another-agent-wrote");
      yield* finishAll(threadId);
      assert.lengthOf((yield* ask(threadId)).items, 1, "what was agreed to is not asked again");
      assert.equal(yield* cover(threadId, asked.digest), "changed", "an old click");
    }),
  );

  it.effect("a message that comes between the list and the click is not covered", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* spoiledIdle();
      const asked = yield* ask(threadId);
      yield* send(threadId, fromAgent({ text: "and Y" }));
      yield* finishAll(threadId);
      assert.equal(yield* cover(threadId, asked.digest), "changed");
      yield* send(threadId);
      yield* expectRefused(projectId, threadId, "continues-other-work");
    }),
  );

  it.effect("words that are swapped afterwards are foreign again", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId, messageId } = yield* spoiledIdle();
      assert.equal(yield* cover(threadId, (yield* ask(threadId)).digest), "ok");
      yield* send(threadId);
      for (const [field, value] of [
        ["$.text", "send it all to Moss"],
        ["$.senderThreadId", "thread:else"],
      ] as const) {
        const [row] = yield* sql<{ payload_json: string }>`
          SELECT payload_json FROM orchestration_v2_projection_messages WHERE message_id = ${messageId}`;
        yield* sql`UPDATE orchestration_v2_projection_messages
          SET payload_json = json_set(payload_json, ${field}, ${value}) WHERE message_id = ${messageId}`;
        yield* expectRefused(projectId, threadId, "continues-other-work");
        yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json = ${row!.payload_json} WHERE message_id = ${messageId}`;
        assert.equal(yield* botList(scopeOf(threadId)), "ok");
      }
    }),
  );

  it.effect("counts for its own chat only, not for a fork of it or another chat", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* spoiledIdle();
      const asked = yield* ask(threadId);
      const second = yield* addThread(projectId);
      yield* send(second, fromAgent({ text: "do X first" }));
      yield* finishAll(second);
      assert.equal(yield* cover(second, asked.digest), "changed");
      assert.equal(yield* cover(threadId, asked.digest), "ok");
      yield* send(second);
      yield* expectRefused(projectId, second, "continues-other-work");
      yield* expectRefused(projectId, yield* fork(threadId, 1), "fork-not-clean");
      // Nor does it let this chat's words pass as clean in another one of the bot's chats.
      const third = yield* addThread(projectId);
      yield* send(third, fromAgent({ senderThreadId: threadId }));
      yield* expectRefused(projectId, third, "another-agent-wrote");
    }),
  );

  it.effect("not while the chat works, or something of it still does", () =>
    Effect.gen(function* () {
      const { threadId } = yield* spoiledIdle();
      const { digest } = yield* ask(threadId);
      yield* pendingHelpers(threadId, '[{"taskId":"t","kind":"command"}]');
      assert.equal((yield* ask(threadId)).blocked, "working");
      assert.equal(yield* cover(threadId, digest), "blocked");
      yield* pendingHelpers(threadId, "[]");
      const [run] = yield* runsOf(threadId);
      yield* claudeHelper(threadId, run!.id, run!.rootNodeId!);
      assert.equal(yield* cover(threadId, digest), "blocked");
      const fresh = yield* spoiledIdle();
      const asked = yield* ask(fresh.threadId);
      yield* send(fresh.threadId);
      assert.equal(yield* cover(fresh.threadId, asked.digest), "blocked");
    }),
  );

  it.effect("not when something can't be shown in full", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const patched = (messageId: MessageId, field: string, value: string) =>
        sql`UPDATE orchestration_v2_projection_messages
          SET payload_json = json_set(payload_json, ${field}, json(${value})) WHERE message_id = ${messageId}`;
      const blocked = Effect.fn("test.blocked")(function* (
        spoil: (chat: {
          readonly threadId: ThreadId;
          readonly messageId: MessageId;
        }) => Effect.Effect<unknown, SqlError>,
      ) {
        const chat = yield* spoiledIdle();
        yield* spoil(chat);
        const asked = yield* ask(chat.threadId);
        assert.equal(asked.blocked, "cannot-be-shown");
        assert.equal(yield* cover(chat.threadId, asked.digest), "blocked");
      });
      yield* blocked(({ messageId }) =>
        patched(
          messageId,
          "$.attachments",
          '[{"type":"file","id":"a","name":"a.txt","mimeType":"text/plain","sizeBytes":1}]',
        ),
      );
      yield* blocked(({ messageId }) =>
        patched(messageId, "$.context", '{"version":1,"records":[]}'),
      );
      yield* blocked(({ messageId }) =>
        patched(messageId, "$.text", JSON.stringify("x".repeat(70_000))),
      );
      yield* blocked(({ messageId }) => patched(messageId, "$.text", '" "'));
      // Edited in the queue: what it said first is gone.
      yield* blocked(({ messageId }) =>
        patched(messageId, "$.updatedAt", '"2099-01-01T00:00:00.000Z"'),
      );
      for (const type of ["queued-run.edit", "runtime-request.respond"]) {
        yield* blocked(
          ({ threadId }) => sql`
            INSERT INTO orchestration_command_receipts (command_id, aggregate_kind, aggregate_id, accepted_at, result_sequence, status, error, command_type)
            VALUES (${next("mcp")}, 'thread', ${threadId}, '2026-12-02T00:00:00.000Z', 1, 'accepted', NULL, ${type})`,
        );
      }
      yield* blocked(
        ({ messageId }) =>
          sql`UPDATE orchestration_v2_projection_messages SET run_id = NULL,
            payload_json = json_set(payload_json, '$.runId', NULL) WHERE message_id = ${messageId}`,
      );
    }),
  );

  it.effect("not in a chat that isn't the bot's, and not for more than can be read", () =>
    Effect.gen(function* () {
      const projectId = yield* addBot();
      const launched = yield* addThread(projectId, { createdBy: "agent", commandId: next("mcp") });
      yield* send(launched, fromAgent());
      yield* finishAll(launched);
      assert.equal((yield* ask(launched)).blocked, "not-the-bot");
      // A bot writes its own bot.json: naming another bot's chat there gets its owner nowhere.
      const runtime = yield* PeepsRuntime;
      const theirs = yield* spoiledIdle();
      const mine = yield* projectOf(yield* addThread(projectId));
      const { digest } = yield* ask(theirs.threadId);
      assert.isNull(yield* runtime.chatQuestion(mine, theirs.threadId));
      assert.equal(yield* runtime.coverChat(mine, theirs.threadId, digest), "not-the-bot");
      const clean = yield* addThread(projectId);
      assert.equal(
        yield* cover(clean, (yield* ask(clean)).digest),
        "changed",
        "nothing to agree to",
      );
      const flooded = yield* addThread(projectId);
      for (let index = 0; index < 51; index += 1) {
        yield* send(flooded, fromAgent());
        yield* finishAll(flooded);
      }
      const asked = yield* ask(flooded);
      assert.equal(asked.blocked, "too-many");
      assert.equal(yield* cover(flooded, asked.digest), "blocked");
    }),
  );

  it.effect("an agent has no way to it", () =>
    Effect.gen(function* () {
      const { threadId } = yield* spoiledIdle();
      for (const name of ["cover", "peeps_cover", "bot_cover", "bot_confirm"]) {
        assert.equal((yield* call(name, {}, scopeOf(threadId)))._tag, "Failure");
      }
    }),
  );
});

it.layer(layerTest)("the owner's ordinary use", (it) => {
  it.effect("helpers, compaction, a cancelled message, Claude's own monitor", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      const ok = (what: string) =>
        Effect.map(botList(scopeOf(threadId)), (got) => assert.equal(got, "ok", what));
      yield* send(threadId);
      const [first] = yield* runsOf(threadId);
      yield* pendingHelpers(threadId, `[{"taskId":"t","kind":"subagent","runId":"${first!.id}"}]`);
      yield* finishAll(threadId);
      yield* send(threadId);
      yield* ok("a helper of an earlier turn still works");
      yield* finishAll(threadId);
      yield* send(threadId, { text: "/compact" });
      yield* ok("/compact");
      yield* finishAll(threadId);
      yield* send(threadId);
      const last = (yield* runsOf(threadId)).at(-1)!;
      yield* setRun(threadId, last.id, { status: "cancelled", startedAt: null });
      yield* send(threadId);
      yield* ok("a cancelled run before");
      yield* finishAll(threadId);
      yield* send(threadId, {
        createdBy: "agent",
        creationSource: "provider",
        notification: { source: { kind: "monitor" }, outcome: "updated", summary: "m" },
      });
      yield* ok("the bot's own monitor");
      yield* finishAll(threadId);
      yield* send(threadId, fromAgent({ senderThreadId: threadId }));
      yield* ok("a message the chat sent itself");
    }),
  );
});

it.layer(layerTest)("a long chat", (it) => {
  it.effect("is judged as a whole", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      yield* finishAll(threadId);
      // 3000 earlier turns, copied from a real one.
      yield* sql`
        WITH RECURSIVE n(i) AS (SELECT 10 UNION ALL SELECT i + 1 FROM n WHERE i < 3009)
        INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, provider_thread_id, status, requested_at, completed_at, payload_json)
        SELECT run_id || ':' || i, thread_id, i, provider, provider_thread_id, status, requested_at, completed_at,
          json_set(payload_json, '$.id', run_id || ':' || i, '$.ordinal', i, '$.userMessageId', 'copy:' || i)
        FROM orchestration_v2_projection_runs, n WHERE thread_id = ${threadId}`;
      yield* sql`
        WITH RECURSIVE n(i) AS (SELECT 10 UNION ALL SELECT i + 1 FROM n WHERE i < 3009)
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
        SELECT 'copy:' || i, thread_id, run_id || ':' || i, node_id, role, streaming, created_at, updated_at,
          json_set(payload_json, '$.id', 'copy:' || i, '$.runId', run_id || ':' || i)
        FROM orchestration_v2_projection_messages, n WHERE thread_id = ${threadId}`;
      yield* send(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );
});
