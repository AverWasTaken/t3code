import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  isOrchestrationV2WorkActive,
  ProjectId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ContextTransfer,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2RuntimeRequest,
  type RunId,
  type RuntimeRequestId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as SqlClient from "effect/sql/SqlClient";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import {
  failEnvironmentAuthInvalid,
  failEnvironmentInternal,
  failEnvironmentScopeRequired,
} from "../auth/http.ts";
import * as ServerConfig from "../config.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";

// This file is the only one in Peeps that imports upstream services, so an upstream change breaks here.
export * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
export * as McpToolAccess from "../mcp/McpToolAccess.ts";
export * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

export type Thread = OrchestrationV2AppThread;
export type Run = OrchestrationV2Run;
export type Message = OrchestrationV2ConversationMessage;
export type Task = ScheduledTask;
export type ContextTransfer = OrchestrationV2ContextTransfer;

export interface Project {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly archived: boolean;
  readonly deleted: boolean;
}

/** A helper T3 started. Its chat is null until it has one, and not on this machine when `remote`. */
export interface Helper {
  readonly childThreadId: ThreadId | null;
  readonly remote: boolean;
}

export type StartedModes = NonNullable<OrchestrationV2RunAttempt["startedModes"]>;

/** An accepted command another agent (or the CLI) sent to a thread. */
export interface AgentCommand {
  readonly type: string;
  /** Not a number when it can't be read; then it counts as any time. */
  readonly at: number;
}

/** Any read that fails. Every check answers "no" to it. */
export class UpstreamReadError extends Schema.TaggedError<UpstreamReadError>()(
  "PeepsUpstreamReadError",
  { read: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Peeps could not read ${this.read}.`;
  }
}

const wrap =
  (read: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError((cause) => new UpstreamReadError({ read, cause })),
      Effect.catchDefect((cause) => Effect.fail(new UpstreamReadError({ read, cause }))),
    );

const toProject = (row: ProjectStore.ProjectRow): Project => ({
  id: row.projectId,
  title: row.title,
  workspaceRoot: row.workspaceRoot,
  archived: row.archivedAt !== null,
  deleted: row.deletedAt !== null,
});

/** Two plain columns, so the raw reads share one check that the tables still look as expected. */
const Row = Schema.Struct({ type: Schema.String, at: Schema.String });

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const events = yield* EventStore.EventStoreV2;
  const schedules = yield* ScheduledTaskService.ScheduledTaskService;
  const sql = yield* SqlClient.SqlClient;
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

  return {
    baseDir,
    stateDir,
    thread: (id: ThreadId) => projections.findThread(id).pipe(wrap("a thread")),
    activeRunId: (id: ThreadId) =>
      projections.getThreadShell(id).pipe(
        Effect.map((shell) => shell?.activeRunId ?? null),
        wrap("a thread's run"),
      ),
    run: (threadId: ThreadId, runId: RunId) =>
      projections.getThreadRecords(threadId, ["runs"], { runIds: [runId] }).pipe(
        Effect.map(({ runs }): Run | undefined => runs.find((run) => run.id === runId)),
        wrap("a run"),
      ),
    allRuns: (threadId: ThreadId) =>
      projections.getThreadRecords(threadId, ["runs"]).pipe(
        Effect.map(({ runs }): readonly Run[] => runs),
        wrap("a thread's runs"),
      ),
    userMessages: (threadId: ThreadId) =>
      projections.getThreadRecords(threadId, ["messages"], { messageRoles: ["user"] }).pipe(
        Effect.map(({ messages }): readonly Message[] =>
          messages.filter((message) => message.role === "user"),
        ),
        wrap("a thread's messages"),
      ),
    /** Those of the runs whose words T3 showed as sent, such as a steer that fell back to the queue. */
    sentRuns: (threadId: ThreadId, runIds: readonly RunId[]) =>
      runIds.length === 0
        ? Effect.succeed<ReadonlySet<RunId>>(new Set())
        : projections
            .getThreadRecords(threadId, ["turnItems"], {
              turnItemTypes: ["user_message"],
              turnItemRunIds: runIds,
            })
            .pipe(
              Effect.map(
                ({ turnItems }): ReadonlySet<RunId> =>
                  new Set(
                    turnItems.flatMap((item) =>
                      item.type === "user_message" && item.runId !== null ? [item.runId] : [],
                    ),
                  ),
              ),
              wrap("what was sent"),
            ),
    /** The modes the run's first turn had, undefined when T3 did not write them down. */
    startedModes: (threadId: ThreadId, runId: RunId) =>
      projections.getThreadRecords(threadId, ["attempts"], { runIds: [runId] }).pipe(
        Effect.map(
          ({ attempts }): StartedModes | undefined =>
            attempts
              .filter((attempt) => attempt.runId === runId)
              .toSorted((a, b) => a.attemptOrdinal - b.attemptOrdinal)[0]?.startedModes,
        ),
        wrap("how a run started"),
      ),
    /** Helpers T3 itself started from a thread. A provider's own are part of the chat. */
    helpers: (threadId: ThreadId) =>
      projections.getThreadRecords(threadId, ["subagents"]).pipe(
        Effect.map(({ subagents }): readonly Helper[] =>
          subagents
            .filter((helper) => helper.origin === "app_owned")
            .map((helper) => ({
              childThreadId: helper.childThreadId,
              remote: helper.remoteChild !== undefined,
            })),
        ),
        wrap("a thread's helpers"),
      ),
    /** Something of the chat's own still works beside its turns, as far as the provider says. */
    hasBackgroundWork: (threadId: ThreadId) =>
      projections
        .getThreadRecords(threadId, ["turnItems", "providerThreads"], {
          turnItemTypes: ["subagent"],
        })
        .pipe(
          Effect.map(
            ({ turnItems, providerThreads }) =>
              turnItems.some((item) => isOrchestrationV2WorkActive(item.status)) ||
              providerThreads.some(
                (provider) => (provider.pendingBackgroundTasks ?? []).length > 0,
              ),
          ),
          wrap("a thread's background work"),
        ),
    contextTransfers: (threadId: ThreadId) =>
      projections.getThreadRecords(threadId, ["contextTransfers"]).pipe(
        Effect.map(({ contextTransfers }): readonly ContextTransfer[] => contextTransfers),
        wrap("a thread's context transfers"),
      ),
    question: (threadId: ThreadId, id: string) =>
      projections.getThreadRecords(threadId, ["runtimeRequests"]).pipe(
        Effect.map(({ runtimeRequests }): OrchestrationV2RuntimeRequest | undefined =>
          runtimeRequests.find((request) => request.id === (id as RuntimeRequestId)),
        ),
        wrap("a question"),
      ),
    /** The command that made the thread. Clients use a uuid, agents `mcp:`, schedules their own id. */
    createdByCommand: (threadId: ThreadId) =>
      events.read({ threadId, eventType: "thread.created", limit: 1 }).pipe(
        Stream.runHead,
        Effect.map((found) =>
          Option.match(found, { onNone: () => null, onSome: (stored) => stored.commandId }),
        ),
        wrap("a thread's first event"),
      ),
    /**
     * What agents did to a thread without leaving their name on a message. No upstream service lists
     * receipts by thread. `identity.integration.test.ts` runs it against the real tables.
     */
    agentCommands: (threadId: ThreadId, types: readonly string[]) =>
      sql`
        SELECT command_type AS "type", accepted_at AS "at"
        FROM orchestration_command_receipts
        WHERE aggregate_kind = 'thread' AND aggregate_id = ${threadId} AND status = 'accepted'
          AND ${sql.in("command_type", types)}
          AND (command_id LIKE 'mcp:%' OR command_id LIKE 'command:mcp:%')
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.map((rows): readonly AgentCommand[] =>
          rows.map((row) => ({ type: row.type, at: Date.parse(row.at) })),
        ),
        wrap("a thread's commands"),
      ),
    project: (id: ProjectId) =>
      projects.get(id, { includeDeleted: true }).pipe(
        Effect.map((row) => Option.getOrNull(Option.map(row, toProject))),
        wrap("a project"),
      ),
    /**
     * Every command that ever made or changed a project. T3 keeps these receipts for good (events
     * only for about a day), so they reach back to who made it.
     */
    projectCommands: (id: ProjectId) =>
      sql`
        SELECT command_type AS "type", command_id AS "at"
        FROM orchestration_command_receipts
        WHERE aggregate_kind = 'project' AND aggregate_id = ${id} AND status = 'accepted'
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.map((rows) => rows.map((row) => ({ type: row.type, id: row.at }))),
        wrap("a project's commands"),
      ),
    projects: projects.list().pipe(
      Effect.map((rows): readonly Project[] => rows.map(toProject)),
      wrap("the projects"),
    ),
    deletedProjects: (ids: readonly ProjectId[]) =>
      ids.length === 0
        ? Effect.succeed<readonly ProjectId[]>([])
        : projects.list({ projectIds: ids, includeDeleted: true }).pipe(
            Effect.map((rows): readonly ProjectId[] =>
              rows.filter((row) => row.deletedAt !== null).map((row) => row.projectId),
            ),
            wrap("the projects"),
          ),
    /** Threads of a project, newest first, deleted and archived ones left out. */
    projectThreads: (projectId: ProjectId, limit: number) =>
      sql`
        SELECT thread_id AS "type", updated_at AS "at"
        FROM orchestration_v2_projection_threads
        WHERE project_id = ${projectId} AND deleted_at IS NULL AND archived_at IS NULL
        ORDER BY updated_at DESC
        LIMIT ${limit}
      `.pipe(
        Effect.flatMap(decodeRows),
        Effect.map((rows): readonly ThreadId[] => rows.map((row) => row.type as ThreadId)),
        wrap("a project's threads"),
      ),
    /** Projects with a run going on right now. */
    awakeProjects: (ids: readonly ProjectId[]) =>
      ids.length === 0
        ? Effect.succeed<ReadonlySet<string>>(new Set())
        : sql`
            SELECT DISTINCT thread.project_id AS "type", '' AS "at"
            FROM orchestration_v2_projection_runs AS run
            JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = run.thread_id
            WHERE ${sql.in("thread.project_id", ids)} AND thread.deleted_at IS NULL
              AND run.status IN ('preparing', 'starting', 'running', 'waiting')
          `.pipe(
            Effect.flatMap(decodeRows),
            Effect.map((rows): ReadonlySet<string> => new Set(rows.map((row) => row.type))),
            wrap("running bots"),
          ),
    tasks: schedules.list().pipe(
      Effect.map(({ tasks }): readonly Task[] => tasks),
      wrap("the schedules"),
    ),
    task: (id: string) =>
      schedules.list().pipe(
        Effect.map(({ tasks }): Task | null => tasks.find((task) => task.id === id) ?? null),
        wrap("the schedules"),
      ),
  };
});

export class PeepsUpstream extends Context.Service<PeepsUpstream, Effect.Success<typeof make>>()(
  "t3/peeps/upstream/PeepsUpstream",
) {}

export const layer = Layer.effect(PeepsUpstream, make).pipe(
  Layer.provide(Layer.mergeAll(ProjectionStore.layer, EventStore.layer, ProjectStore.layer)),
);

/** T3's own sign-in: cookie (own origin only), bearer or DPoP. Agent, link and guest tokens fail. */
const requireScope = Effect.fn("Peeps.requireScope")(function* (
  scope: typeof AuthOrchestrationReadScope | typeof AuthOrchestrationOperateScope,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* auth.authenticateHttpRequest(request).pipe(
    Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
      failEnvironmentAuthInvalid(
        EnvironmentAuth.serverAuthCredentialReason(error),
        EnvironmentAuth.serverAuthDpopFailureReason(error),
      ),
    ),
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
      failEnvironmentInternal("internal_error", error),
    ),
  );
  if (!session.scopes.includes(scope)) return yield* failEnvironmentScopeRequired(scope);
});

export const requireReader = requireScope(AuthOrchestrationReadScope);
/** Whoever may also start turns and save schedules: the owner's own clients. */
export const requireOperator = requireScope(AuthOrchestrationOperateScope);
