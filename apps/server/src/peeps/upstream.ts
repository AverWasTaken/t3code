import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type ProjectId,
  type OrchestrationV2AppThread,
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

// This file is the only one in Peeps that imports upstream services, so an upstream change breaks here.
export * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
export * as McpToolAccess from "../mcp/McpToolAccess.ts";
export * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

export type Thread = OrchestrationV2AppThread;

export interface Project {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly archived: boolean;
  readonly deleted: boolean;
}

/** Any read that fails. Every check answers "no" to it. */
export class UpstreamReadError extends Schema.TaggedError<UpstreamReadError>()(
  "PeepsUpstreamReadError",
  { read: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `T3 Code could not read ${this.read}.`;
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
    /** The command that made the thread. Clients use a uuid, agents `mcp:`, schedules their own id. */
    createdByCommand: (threadId: ThreadId) =>
      events.read({ threadId, eventType: "thread.created", limit: 1 }).pipe(
        Stream.runHead,
        Effect.map((found) =>
          Option.match(found, { onNone: () => null, onSome: (stored) => stored.commandId }),
        ),
        wrap("a thread's first event"),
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
