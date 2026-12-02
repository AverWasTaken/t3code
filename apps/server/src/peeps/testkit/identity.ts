import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type RunId,
  ScheduledTask,
  ScheduledTaskError,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- calls tools in a test, registers none
import { McpSchema, McpServer } from "effect/ai";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { CodexProviderCapabilitiesV2 } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "../../orchestration-v2/ThreadSearch.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerRuntimeStartup from "../../serverRuntimeStartup.ts";
import * as ServerSettings from "../../serverSettings.ts";
import type { Refusal } from "../identity.ts";
import * as Peeps from "../Peeps.ts";
import { PeepsRuntime } from "../runtime.ts";

export const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed here"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

export const tasks = new Map<string, ScheduledTask>();
const layerSchedules = Layer.mock(ScheduledTaskService.ScheduledTaskService)({
  list: () => Effect.sync(() => ({ tasks: [...tasks.values()] })),
  setEnabled: ({ id, enabled }) =>
    Effect.suspend(() => {
      const task = tasks.get(id);
      // As T3: a one-time task whose time has passed can't be switched on.
      const passed =
        task?.schedule.type === "once" && Date.parse(task.schedule.runAt) < passedBefore.at;
      if (task === undefined || (enabled && (passed || refusesOn.has(id)))) {
        return Effect.fail(new ScheduledTaskError({ message: "no" }));
      }
      const next = { ...task, enabled };
      tasks.set(id, next);
      switched.push(`${id} ${enabled ? "on" : "off"}`);
      return Effect.succeed({ task: next } as never);
    }),
});
/** What the test says T3 does with schedules, and did. */
export const switched: string[] = [];
export const refusesOn = new Set<string>();
export const passedBefore = { at: 0 };
const layerStartup = Layer.mock(ServerRuntimeStartup.ServerRuntimeStartup)({
  // The tests call the clock's step themselves.
  awaitCommandReady: Effect.never,
});
const layerDatabase = SqlitePersistence.layerMemory;
const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "peeps-identity-",
}).pipe(Layer.provideMerge(NodeServices.layer));
const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
  { name: "peeps-identity" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: layerDatabase, runEffectWorker: false },
);
const layerThreads = ThreadManagement.layer.pipe(
  Layer.provide(layerOrchestrator),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
);
// The real tools, with the runtime a server provides, on the real orchestrator and its tables.
export const layerTest = Layer.mergeAll(
  Peeps.mcpTools(McpHttpServer.toolkitRegistration),
  McpHttpServer.layerThreadToolkit,
  McpHttpServer.layerToolSearch,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(Peeps.runtime),
  Layer.provideMerge(
    Layer.mergeAll(
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      layerOrchestrator,
      layerThreads,
      layerSchedules,
      layerStartup,
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(ThreadSearch.ThreadSearch)({}),
      layerDatabase,
      NodeCrypto.layer,
    ),
  ),
  Layer.provideMerge(layerConfig),
);

const Json = Schema.fromJsonString(Schema.Unknown);
const decodeJson = Schema.decodeSync(Json);
const parseJson = (text: string) => decodeJson(text) as Record<string, unknown>;
export const toJson = Schema.encodeSync(Json);

let counter = 0;
export const next = (prefix: string) => `${prefix}:${(counter += 1)}`;

const projectCommand = Effect.fn("test.projectCommand")(function* (
  projectId: ProjectId,
  type: "project.create" | "project.meta.update",
  commandId: string,
  payload: Record<string, unknown>,
) {
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const at = DateTime.formatIso(now);
  yield* sink.commitProjectCommand({
    commandId: CommandId.make(commandId),
    projectId,
    commandType: type,
    acceptedAt: now,
    event: {
      eventId: EventId.make(next("event")),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: at,
      commandId: CommandId.make(commandId),
      causationEventId: null,
      correlationId: CommandId.make(commandId),
      metadata: {},
      type: type === "project.create" ? "project.created" : "project.meta-updated",
      payload: { projectId, updatedAt: at, ...payload },
    } as unknown as Parameters<typeof sink.commitProjectCommand>[0]["event"],
  });
});

export const uuid = () => `00000000-0000-4000-8000-${String((counter += 1)).padStart(12, "0")}`;

const folderPath = Effect.fn("test.folderPath")(function* (folder: string) {
  const { baseDir } = yield* ServerConfig.ServerConfig;
  return (yield* Path.Path).join(baseDir, ...folder.split("/"));
});

export const addProject = Effect.fn("test.addProject")(function* (
  folder: string,
  id: string = uuid(),
  commandId: string = uuid(),
) {
  const projectId = ProjectId.make(id);
  yield* projectCommand(projectId, "project.create", commandId, {
    title: `Bot ${folder}`,
    workspaceRoot: yield* folderPath(folder),
    defaultModelSelection: null,
    faviconPath: null,
    projectIcon: null,
    scripts: [],
    createdAt: "2026-12-02T00:00:00.000Z",
  });
  return projectId;
});

/** `t3_project_update` as T3 commits it. */
export const repoint = Effect.fn("test.repoint")(function* (
  projectId: ProjectId,
  folder: string,
  commandId = next("mcp"),
) {
  yield* projectCommand(projectId, "project.meta.update", commandId, {
    workspaceRoot: yield* folderPath(folder),
  });
});

export const addBot = () => addProject(`bots/${next("bot").replace(":", "-")}`);

export const addThread = Effect.fn("test.addThread")(function* (
  projectId: ProjectId,
  options: {
    readonly createdBy?: "user" | "agent" | "system";
    readonly commandId?: string;
    readonly extra?: Record<string, unknown>;
  } = {},
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadId = ThreadId.make(next("thread"));
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(options.commandId ?? next("uuid")),
    threadId,
    projectId,
    title: "Chat",
    modelSelection: { instanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: options.createdBy ?? "user",
    creationSource: options.createdBy === "agent" ? "mcp" : "web",
    ...options.extra,
  } as Parameters<typeof orchestrator.dispatch>[0]);
  return threadId;
});

export const send = Effect.fn("test.send")(function* (
  threadId: ThreadId,
  fields: Record<string, unknown> = {},
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* TestClock.adjust("1 second");
  const messageId = MessageId.make((fields.messageId as string | undefined) ?? next("message"));
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(next("uuid")),
    threadId,
    text: "hello",
    attachments: [],
    dispatchMode: {
      type: fields.notification === undefined ? "start_immediately" : "queue_after_active",
    },
    createdBy: "user",
    creationSource: "web",
    ...fields,
    messageId,
  } as Parameters<typeof orchestrator.dispatch>[0]);
  return messageId;
});

export const runsOf = (threadId: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (store) =>
    Effect.map(store.getThreadRecords(threadId, ["runs"]), ({ runs }) =>
      runs.toSorted((a, b) => a.ordinal - b.ordinal),
    ),
  );

/** Moves a stored run along without a provider. */
export const setRun = Effect.fn("test.setRun")(function* (
  threadId: ThreadId,
  runId: RunId,
  patch: Record<string, unknown>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ payload_json: string }>`
    SELECT payload_json FROM orchestration_v2_projection_runs WHERE run_id = ${runId}`;
  const payload = { ...parseJson(rows[0]!.payload_json), ...patch };
  yield* sql`UPDATE orchestration_v2_projection_runs
    SET status = ${payload.status}, payload_json = ${toJson(payload)}
    WHERE run_id = ${runId} AND thread_id = ${threadId}`;
});

export const finishRun = (threadId: ThreadId, runId: RunId) =>
  setRun(threadId, runId, {
    status: "completed",
    startedAt: "1970-01-01T00:00:00.001Z",
    completedAt: "1970-01-01T00:00:00.002Z",
  });

export const finishAll = Effect.fn("test.finishAll")(function* (threadId: ThreadId) {
  for (const run of yield* runsOf(threadId)) yield* finishRun(threadId, run.id);
});

export const scopeOf = (
  threadId: ThreadId,
  subagent = false,
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:test"),
  requestNamespace: "namespace",
  thread: {
    threadId,
    providerSessionId: `session:${threadId}`,
    providerInstanceId: instanceId,
    subagent,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

export const call = (
  name: string,
  args: Record<string, unknown>,
  scope: McpInvocationContext.McpInvocationScope,
) =>
  Effect.flatMap(McpServer.McpServer, (server) =>
    server
      .callTool({ name, arguments: args })
      .pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        Effect.provideService(McpSchema.McpServerClient, client),
        Effect.result,
      ),
  );

export const EARLY = "1970-01-01T00:00:00.001Z";

export const pendingHelpers = (threadId: ThreadId, tasks: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      UPDATE orchestration_v2_projection_provider_threads
      SET payload_json = json_set(payload_json, '$.pendingBackgroundTasks', json(${tasks}))
      WHERE json_extract(payload_json, '$.appThreadId') = ${threadId}`,
  );

/** What `bot_list` says: "ok", the refusal, or "hidden" when the thread has no such tool. */
export const botList = Effect.fn("test.botList")(function* (
  scope: McpInvocationContext.McpInvocationScope,
) {
  const result = yield* call("bot_list", {}, scope);
  if (result._tag === "Failure") return "hidden" as const;
  return result.success.isError === true ? ("refused" as const) : ("ok" as const);
});

/** Why, from the audit the bot's own page shows. */
export const lastRefusal = Effect.fn("test.lastRefusal")(function* (projectId: ProjectId) {
  const runtime = yield* PeepsRuntime;
  const project = yield* runtime.bot(projectId);
  if (project === null) return null;
  const { items } = yield* runtime.activityOf(project, { before: null, limit: 10 });
  return (items.find((item) => item.kind === "bot.refused")?.result ?? null) as Refusal | null;
});

export const expectRefused = Effect.fn("test.expectRefused")(function* (
  projectId: ProjectId,
  threadId: ThreadId,
  why: Refusal,
) {
  assert.equal(yield* botList(scopeOf(threadId)), "refused", why);
  assert.equal(yield* lastRefusal(projectId), why);
});

export const ownerChat = Effect.fn("test.ownerChat")(function* () {
  const projectId = yield* addBot();
  const threadId = yield* addThread(projectId);
  return { projectId, threadId };
});

export const task = (
  projectId: ProjectId,
  patch: Partial<ScheduledTask> & { readonly id: string },
): ScheduledTask =>
  ({
    title: "Daily",
    prompt: "check my PRs",
    enabled: true,
    schedule: { type: "interval", everyMs: 60_000 },
    projectId,
    threadId: null,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId, model: "gpt-5" },
    runtimeMode: "auto",
    interactionMode: "default",
    createdBy: "agent",
    creationSource: "mcp",
    createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...patch,
  }) as unknown as ScheduledTask;

/** A question the bot asked; its answer comes back as a message. */
export const ask = Effect.fn("test.ask")(function* (threadId: ThreadId) {
  const sink = yield* EventSink.EventSinkV2;
  const run = (yield* runsOf(threadId)).at(-1)!;
  const now = yield* DateTime.now;
  const requestId = RuntimeRequestId.make(next("request"));
  const base = { threadId, runId: run.id, nodeId: run.rootNodeId!, occurredAt: now };
  yield* sink.write({
    events: [
      {
        ...base,
        id: EventId.make(next("event")),
        type: "runtime-request.updated",
        payload: {
          id: requestId,
          nodeId: run.rootNodeId!,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: now,
          resolvedAt: null,
        },
      },
      {
        ...base,
        id: EventId.make(next("event")),
        type: "turn-item.updated",
        payload: {
          id: TurnItemId.make(next("item")),
          threadId,
          runId: run.id,
          nodeId: run.rootNodeId!,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 99,
          status: "waiting",
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          type: "user_input_request",
          requestId,
          responseMode: "message",
          questions: [
            {
              id: "q",
              header: "Which",
              question: "Which one?",
              options: [{ label: "A", description: "a" }],
            },
          ],
        },
      },
    ] as Parameters<typeof sink.write>[0]["events"],
  });
  return requestId;
});

export const background = {
  createdBy: "agent",
  creationSource: "provider",
  notification: { source: { kind: "command" }, outcome: "completed", summary: "done" },
};

/** The two rows Claude's adapter writes for a helper. */
export const claudeHelper = Effect.fn("test.claudeHelper")(function* (
  threadId: ThreadId,
  runId: RunId,
  parentNodeId: string,
) {
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const id = next("node");
  const base = { threadId, runId, nodeId: id, occurredAt: now };
  const ref = { driver: "claudeAgent", nativeId: id, strength: "strong" };
  const both = {
    threadId,
    runId,
    origin: "provider_native",
    driver: "claudeAgent",
    providerInstanceId: instanceId,
    providerThreadId: null,
    childThreadId: null,
    prompt: "p",
    title: "t",
    status: "running",
    result: null,
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
  yield* sink.write({
    events: [
      {
        ...base,
        id: EventId.make(next("event")),
        type: "subagent.updated",
        payload: {
          ...both,
          id,
          parentNodeId,
          createdBy: "agent",
          nativeTaskRef: ref,
          model: null,
        },
      },
      {
        ...base,
        id: EventId.make(next("event")),
        type: "turn-item.updated",
        payload: {
          ...both,
          id: TurnItemId.make(next("item")),
          nodeId: id,
          providerTurnId: null,
          nativeItemRef: ref,
          parentItemId: null,
          ordinal: 50,
          type: "subagent",
          subagentId: id,
        },
      },
    ] as unknown as Parameters<typeof sink.write>[0]["events"],
  });
});
