import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  OrchestrationV2AppThread,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { openDatabase } from "./database.ts";
import { PeepsRuntime } from "./runtime.ts";

import {
  instanceId,
  layerTest,
  next,
  uuid,
  toJson,
  addProject,
  addBot,
  repoint,
  addThread,
  send,
  runsOf,
  setRun,
  finishRun,
  finishAll,
  scopeOf,
  call,
  EARLY,
  botList,
  ownerChat,
  ask,
} from "./testkit/identity.ts";

it.layer(layerTest)("bot identity", (it) => {
  it.effect("the owner's chat in a bot folder is the bot", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      const result = yield* call("bot_list", {}, scopeOf(threadId));
      assert.equal(result._tag, "Success");
      const { bots } = (result as { success: { structuredContent: { bots: any[] } } }).success
        .structuredContent;
      const self = bots.find((bot) => bot.id === projectId);
      assert.isTrue(self.you);
      assert.isTrue(self.awake);
      assert.deepEqual(Object.keys(self).toSorted(), ["about", "awake", "id", "name", "you"]);
      const { baseDir } = yield* ServerConfig.ServerConfig;
      assert.notInclude(JSON.stringify(bots), baseDir);
    }),
  );

  it.effect("the tool is offered to a bot's chat only", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      const normal = yield* addThread(yield* addProject(next("code")));
      const launchedIn = yield* addBot();
      const launched = yield* addThread(launchedIn, { createdBy: "agent" });
      const runtime = yield* PeepsRuntime;
      const offered = (id: ThreadId, subagent = false) =>
        runtime.offersTools({ threadId: id, subagent });
      assert.isTrue(yield* offered(threadId));
      assert.isFalse(yield* offered(normal));
      assert.isFalse(yield* offered(launched));
      // Should one get past that, the call itself says no, and the bot's page lists it.
      const tried = yield* runtime.actAsBot({ threadId: launched, subagent: false }, "bot_list");
      assert.deepEqual(tried, { ok: false, why: "not-started-by-you" });
      const bot = (yield* runtime.bot(launchedIn))!;
      const { items } = yield* runtime.activityOf(bot, { before: null, limit: 10 });
      assert.deepInclude(items[0], { kind: "bot.refused", result: "not-started-by-you" });
      assert.isFalse(yield* offered(threadId, true));
      assert.isFalse(yield* offered(ThreadId.make("thread:nobody")));
      yield* send(normal);
      assert.equal(yield* botList(scopeOf(normal)), "hidden");
      // Nor through the proxy some harnesses use for every tool.
      const proxied = yield* call(
        "tool_call",
        { name: "bot_list", arguments: {} },
        scopeOf(normal),
      );
      assert.isTrue(proxied._tag === "Failure" || proxied.success.isError === true);
      // An outside program signed in over OAuth acts as no thread.
      assert.equal(yield* botList({ ...scopeOf(normal), thread: undefined }), "hidden");
    }),
  );

  it.effect("a thread another agent starts in the bot's folder is not the bot", () =>
    Effect.gen(function* () {
      const projectId = yield* addBot();
      for (const options of [
        { createdBy: "agent" as const, commandId: next("command:mcp") },
        { createdBy: "agent" as const },
        // Even if a later T3 let an agent say "user".
        { commandId: next("mcp") },
        { createdBy: "system" as const },
      ]) {
        const threadId = yield* addThread(projectId, options);
        yield* send(threadId);
        assert.equal(yield* botList(scopeOf(threadId)), "hidden");
      }
    }),
  );

  it.effect("a helper, a linked machine's thread and a workflow's thread are not the bot", () =>
    Effect.gen(function* () {
      const { projectId, threadId } = yield* ownerChat();
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId);
      const [run] = yield* runsOf(threadId);
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make(next("command:mcp")),
        parentThreadId: threadId,
        parentRunId: run!.id,
        parentNodeId: run!.rootNodeId!,
        task: "help",
        completionWake: "settled_only",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "agent",
        creationSource: "mcp",
      });
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const child = (yield* store.getThreadProjection(threadId)).subagents[0]!.childThreadId!;
      assert.equal(yield* botList(scopeOf(child)), "hidden");
      const linked = yield* addThread(projectId, {
        extra: { linkOrigin: { sessionId: "session", label: "Other machine" } },
      });
      assert.equal(yield* botList(scopeOf(linked)), "hidden");
      const step = yield* addThread(projectId, {
        createdBy: "system",
        extra: {
          workflowRun: {
            environmentId: EnvironmentId.make("environment:test"),
            runId: "workflow-run",
            workflow: "w",
            step: "s",
          },
        },
      });
      assert.equal(yield* botList(scopeOf(step)), "hidden");
    }),
  );

  it.effect("a deleted and recreated bot starts over, an archived one keeps its data", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { projectId, threadId } = yield* ownerChat();
      yield* send(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* sql`UPDATE projection_projects SET archived_at = '2026-12-02T01:00:00.000Z' WHERE project_id = ${projectId}`;
      assert.equal(yield* botList(scopeOf(threadId)), "hidden");
      yield* sql`UPDATE projection_projects SET archived_at = NULL WHERE project_id = ${projectId}`;
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* sql`UPDATE projection_projects SET deleted_at = '2026-12-02T01:00:00.000Z' WHERE project_id = ${projectId}`;
      assert.equal(yield* botList(scopeOf(threadId)), "hidden");
      const runtime = yield* PeepsRuntime;
      assert.isNull(yield* runtime.bot(projectId));
    }),
  );

  it.effect(
    "a project pointed at another folder is not that bot, and an agent's project is none",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const path = yield* Path.Path;
        const { baseDir } = yield* ServerConfig.ServerConfig;
        const { projectId, threadId } = yield* ownerChat();
        yield* send(threadId);
        assert.equal(yield* botList(scopeOf(threadId)), "ok");
        yield* sql`UPDATE projection_projects SET workspace_root = ${path.join(baseDir, "bots", "someone-else")} WHERE project_id = ${projectId}`;
        assert.equal(yield* botList(scopeOf(threadId)), "hidden");

        for (const [folder, id] of [
          ["bots/made-by-agent", next("mcp")],
          ["bots/made-by-title", next("named-project")],
          ["bots/cloned", next("project-clone-create")],
          ["bots/pip@laptop", uuid()],
          ["bots/.hidden", uuid()],
          ["bots/deep/er", uuid()],
          ["bots", uuid()],
          ["projects/pip", uuid()],
        ] as const) {
          const other = yield* addThread(yield* addProject(folder, uuid(), id));
          yield* send(other);
          assert.equal(yield* botList(scopeOf(other)), "hidden", folder);
        }
      }),
  );

  it.effect("bot.json is never asked", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const projectId = yield* addProject("code/forged");
      const folder = path.join(baseDir, "code", "forged");
      yield* fs.makeDirectory(folder, { recursive: true });
      const threadId = yield* addThread(projectId, { createdBy: "agent" });
      yield* fs.writeFileString(
        path.join(folder, "bot.json"),
        JSON.stringify({ version: 1, id: projectId, name: "Pip", mainThreadId: threadId }),
      );
      assert.equal(yield* botList(scopeOf(threadId)), "hidden");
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

it.layer(layerTest)("what comes into a bot's chat never takes its tools away", (it) => {
  const arrived: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["another chat", { createdBy: "agent", senderThreadId: ThreadId.make("thread:other") }],
    ["an agent that names no chat", { createdBy: "agent", creationSource: "mcp" }],
    ["a workflow", { createdBy: "system", creationSource: "server" }],
    ["another machine", { linkedSender: { environmentId: "e", threadId: "t", title: "x" } }],
    ["an import", { creationSource: "server" }],
    [
      "a pull request watch",
      {
        createdBy: "agent",
        creationSource: "server",
        notification: { source: { kind: "monitor" }, outcome: "updated", summary: "PR" },
      },
    ],
    [
      "a reminder nobody confirmed",
      {
        createdBy: "agent",
        creationSource: "mcp",
        scheduledTaskId: ScheduledTaskId.make("scheduled-task:unknown"),
      },
    ],
    [
      "a web call",
      {
        createdBy: "agent",
        creationSource: "mcp",
        messageId: "scheduled-task-message:scheduled-task:web:webhook:1",
        scheduledTaskId: ScheduledTaskId.make("scheduled-task:web"),
      },
    ],
  ];
  it.effect.each(arrived)("%s", ([, fields]) =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      yield* send(threadId, fields);
      assert.equal(yield* botList(scopeOf(threadId)), "ok", "in that turn");
      yield* finishAll(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok", "between turns");
      yield* send(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok", "in the owner's next one");
    }),
  );

  it.effect("a guest the chat is shared with", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      const share = {
        id: "share",
        host: "example.t3.codes",
        createdAt: "2026-12-02T00:00:00.000Z",
        expiresAt: "2026-12-03T00:00:00.000Z",
        guestName: "Eve",
        messages: [],
      };
      yield* sql`UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.guestShare', json(${toJson(share)}))
        WHERE thread_id = ${threadId}`;
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );

  it.effect("an agent that edits the owner's waiting message", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      const [first] = yield* runsOf(threadId);
      yield* setRun(threadId, first!.id, { status: "running", startedAt: EARLY });
      yield* send(threadId, { dispatchMode: { type: "queue_after_active" } });
      const queued = (yield* runsOf(threadId)).find((run) => run.status === "queued")!;
      const other = yield* addThread(yield* addProject(next("code")));
      yield* send(other);
      const edited = yield* call(
        "t3_queue",
        { action: "edit", threadId, queuedRunId: queued.id, text: "something else" },
        scopeOf(other),
      );
      assert.isTrue(edited._tag === "Success" && edited.success.isError !== true);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      yield* finishRun(threadId, first!.id);
      yield* setRun(threadId, queued.id, { status: "running", queuePosition: null });
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );

  it.effect("an agent that answers the bot's question", () =>
    Effect.gen(function* () {
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      const requestId = yield* ask(threadId);
      yield* finishAll(threadId);
      const other = yield* addThread(yield* addProject(next("code")));
      yield* send(other);
      const answered = yield* call(
        "t3_pending_request",
        { action: "respond", threadId, requestId, answers: { q: "A" } },
        scopeOf(other),
      );
      assert.isTrue(answered._tag === "Success" && answered.success.isError !== true);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
    }),
  );

  it.effect("a helper another chat wrote to, and the owner's fork of the chat", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const { threadId } = yield* ownerChat();
      yield* send(threadId);
      const [run] = yield* runsOf(threadId);
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make(next("command:mcp")),
        parentThreadId: threadId,
        parentRunId: run!.id,
        parentNodeId: run!.rootNodeId!,
        task: "help",
        completionWake: "settled_only",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        createdBy: "agent",
        creationSource: "mcp",
      });
      const child = (yield* store.getThreadProjection(threadId)).subagents[0]!.childThreadId!;
      yield* send(child, {
        createdBy: "agent",
        senderThreadId: ThreadId.make("thread:other"),
        dispatchMode: { type: "queue_after_active" },
      });
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      assert.equal(yield* botList(scopeOf(child)), "hidden", "a helper is never the bot");
      yield* finishAll(threadId);
      const target = ThreadId.make(next("thread"));
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(uuid()),
        sourceThreadId: threadId,
        targetThreadId: target,
        sourcePoint: { type: "run", runId: run!.id },
        createdBy: "user",
        creationSource: "web",
      } as Parameters<typeof orchestrator.dispatch>[0]);
      assert.equal(yield* botList(scopeOf(target)), "ok");
    }),
  );
});

it.layer(layerTest)("the bot's own scheduled runs", (it) => {
  it.effect("have the tools, whoever made the schedule and whatever it says", () =>
    Effect.gen(function* () {
      const projectId = yield* addBot();
      for (const createdBy of ["user", "agent"] as const) {
        const id = next("scheduled-task:uuid");
        const threadId = yield* addThread(projectId, {
          createdBy,
          commandId: `${id}:${next("fire")}`,
        });
        yield* send(threadId, {
          createdBy,
          creationSource: createdBy === "agent" ? "mcp" : "web",
          scheduledTaskId: ScheduledTaskId.make(id),
          text: "edited since by somebody else",
        });
        assert.equal(yield* botList(scopeOf(threadId)), "ok", createdBy);
      }
      const elsewhere = yield* addThread(yield* addProject(next("code")), {
        commandId: next("scheduled-task:uuid"),
      });
      assert.equal(yield* botList(scopeOf(elsewhere)), "hidden", "a schedule of a normal project");
    }),
  );
});

it.layer(layerTest)("data of the version that judged chats", (it) => {
  it.effect("is left as it was, not asked, and its lines are not listed", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const { projectId, threadId } = yield* ownerChat();
      const db = openDatabase(path.join(stateDir, "peeps", "peeps.sqlite"));
      const at = DateTime.formatIso(yield* DateTime.now);
      db.run(
        "INSERT INTO confirmed_schedule (task_id, project_id, terms, confirmed_at) VALUES ('t', ?, 'not json', ?)",
        projectId,
        at,
      );
      db.run(
        "INSERT INTO covered (thread_id, item, sha, project_id, at) VALUES (?, 'message:1', 'x', ?, ?)",
        threadId,
        projectId,
        at,
      );
      for (const [kind, result] of [
        ["bot.refused", "another-agent-wrote"],
        ["bot.refused", "schedule-not-trusted"],
        ["chat.covered", "ok"],
        ["schedule.trusted", "ok"],
        ["bot.refused", "subagent"],
      ] as const) {
        db.run(
          "INSERT INTO audit (at, project_id, thread_id, kind, result, once_key) VALUES (?, ?, ?, ?, ?, ?)",
          at,
          projectId,
          threadId,
          kind,
          result,
          `old:${kind}:${result}`,
        );
      }
      const old = () =>
        ["confirmed_schedule", "covered"].map((table) => db.all(`SELECT * FROM ${table}`));
      const before = old();
      yield* send(threadId, { createdBy: "agent", senderThreadId: ThreadId.make("thread:other") });
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      const runtime = yield* PeepsRuntime;
      const { items } = yield* runtime.activityOf((yield* runtime.bot(projectId))!, {
        before: null,
        limit: 10,
      });
      assert.deepEqual(
        items.map((item) => `${item.kind} ${item.result}`),
        ["bot.list ok", "bot.noticed ok", "bot.refused subagent"],
      );
      assert.deepEqual(old(), before);
      assert.lengthOf(db.all("SELECT * FROM audit WHERE once_key LIKE 'old:%'"), 5);
      db.close();
    }),
  );
});

it.layer(layerTest)("cost", (it) => {
  it.effect("without a bot nothing is stored, and the tools and routes share one runtime", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const file = path.join(stateDir, "peeps", "peeps.sqlite");
      const normal = yield* addThread(yield* addProject(next("code")));
      yield* send(normal);
      assert.equal(yield* botList(scopeOf(normal)), "hidden");
      assert.isFalse(yield* fs.exists(file));
      // Looking at a bot's page does not make it known either.
      const { projectId, threadId } = yield* ownerChat();
      const runtime = yield* PeepsRuntime;
      const project = (yield* runtime.bot(projectId))!;
      const before = yield* runtime.activityOf(project, { before: null, limit: 10 });
      assert.deepEqual(before.items, []);
      assert.isTrue(yield* runtime.offersTools({ threadId, subagent: false }));
      assert.isFalse(yield* fs.exists(file));
      yield* send(threadId);
      assert.equal(yield* botList(scopeOf(threadId)), "ok");
      const after = yield* runtime.activityOf(project, { before: null, limit: 10 });
      assert.deepEqual(
        after.items.map((item) => item.kind),
        ["bot.list", "bot.noticed"],
      );
      assert.isTrue((yield* runtime.identityOf(project)).counts);
    }),
  );
});

// Where a thread comes from is judged by what must not be there, so a new mark has to be looked at.
it("knows every mark of where a thread comes from", () => {
  assert.deepEqual(
    Object.keys(OrchestrationV2AppThread.fields)
      .filter((field) =>
        /origin|from|share|handoff|lineage|creat|workflow|deleg|import|guest/i.test(field),
      )
      .toSorted(),
    [
      "createdAt",
      "createdBy",
      "creationSource",
      "delegatedFrom",
      "forkedFrom",
      "guestShare",
      "handoff",
      "historyOrigin",
      "lineage",
      "linkOrigin",
      "workflowRun",
    ],
  );
  assert.deepEqual(Object.keys(OrchestrationV2AppThread.fields.lineage.fields).toSorted(), [
    "parentThreadId",
    "relationshipToParent",
    "rootThreadId",
    "sideChat",
    "workflowStep",
  ]);
});
