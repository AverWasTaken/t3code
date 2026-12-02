import { ThreadId } from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";

import { MAX_PAGE } from "./audit.ts";
import type { PeepsDatabaseError } from "./database.ts";
import { Preset } from "./policy.ts";
import { PeepsRuntime } from "./runtime.ts";
import { requireOperator, requireReader } from "./upstream.ts";

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
/** A schedule's words come back with the click that trusts it. */
const MAX_BODY = 512 * 1024;

/** `peeps` marks an answer as ours: an older server sends the app's page for unknown addresses. */
const json = (body: Record<string, unknown>, status = 200) =>
  HttpServerResponse.jsonUnsafe({ peeps: 1, ...body }, { status, headers: HEADERS });

const notFound = json({ error: "not_found" }, 404);
const badRequest = json({ error: "bad_request" }, 400);

const cursor = (text: string | null) =>
  text !== null && /^\d{1,15}$/.test(text) ? Number(text) : null;

/** Why it failed is in the server's log; the page only needs to know that it did. */
const orUnavailable = <E, R>(handle: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  handle.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("peeps request failed", { cause }).pipe(
        Effect.as(json({ state: "unavailable", reason: "failed" })),
      ),
    ),
  );

const signedIn = <E, R>(handle: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  requireReader.pipe(
    Effect.matchEffect({
      onFailure: HttpServerRespondable.toResponse,
      onSuccess: () => orUnavailable(handle),
    }),
  );

/** What a click sends. JSON only, so another site's form can't post it. */
const readBody = Effect.fn("Peeps.readBody")(function* <S extends Schema.Top>(body: S) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!(request.headers["content-type"] ?? "").startsWith("application/json")) return null;
  if (!(Number(request.headers["content-length"] ?? "0") <= MAX_BODY)) return null;
  const sent = yield* request.arrayBuffer.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY)),
    Effect.option,
  );
  if (Option.isNone(sent) || sent.value.byteLength > MAX_BODY) return null;
  const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(body))(
    new TextDecoder().decode(sent.value),
  ).pipe(Effect.option);
  return Option.getOrNull(decoded);
});

type Runtime = PeepsRuntime["Service"];
type Bot = Parameters<Runtime["identityOf"]>[0];

const botOf = Effect.fn("Peeps.botOf")(function* (
  runtime: Runtime,
  which: "bot" | "botOrPaused" = "bot",
) {
  const { projectId } = yield* HttpRouter.params;
  return projectId === undefined || projectId.length > 200
    ? null
    : yield* runtime[which](projectId);
});

/** A bot's page. Reading it never writes, so it can't be used to make a project known to Peeps. */
const botRoute = <E>(
  runtime: Runtime,
  path: `/${string}`,
  handle: (
    project: Bot,
    query: URLSearchParams,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, HttpRouter.RouteContext>,
  which: "bot" | "botOrPaused" = "bot",
) =>
  HttpRouter.add(
    "GET",
    path,
    signedIn(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const project = yield* botOf(runtime, which);
        if (project === null) return notFound;
        return yield* handle(project, new URLSearchParams(request.url.split("?", 2)[1] ?? ""));
      }),
    ),
  );

/** One of the owner's clicks. */
const clickRoute = <S extends Schema.Top, E, R>(
  path: `/${string}`,
  body: S,
  handle: (body: S["Type"]) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  HttpRouter.add(
    "POST",
    path,
    requireOperator.pipe(
      Effect.matchEffect({
        onFailure: HttpServerRespondable.toResponse,
        onSuccess: () =>
          readBody(body).pipe(
            Effect.flatMap((sent) => (sent === null ? Effect.succeed(badRequest) : handle(sent))),
            orUnavailable,
          ),
      }),
    ),
  );

const unavailable = (error: PeepsDatabaseError) =>
  Effect.succeed(json({ state: "unavailable", reason: error.problem }));

const ShortText = Schema.String.check(Schema.isMaxLength(300));

const ConfirmBody = Schema.Struct({ folder: ShortText, known: Schema.NullOr(ShortText) });
const CoverBody = Schema.Struct({ digest: ShortText });
const TrustBody = Schema.Struct({
  seen: Schema.Struct({
    prompt: Schema.String,
    projectId: ShortText,
    threadId: Schema.NullOr(ShortText),
    threadMode: ShortText,
    runtimeMode: ShortText,
    interactionMode: ShortText,
    workspaceStrategy: Schema.Unknown,
    modelSelection: Schema.Unknown,
    schedule: Schema.Unknown,
  }),
});

const Nothing = Schema.Struct({});
const Seen = Schema.NullOr(ShortText);
const PresetBody = Schema.Struct({ preset: Preset, seen: Seen });
const PolicyBody = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(4_000)),
  seen: Seen,
});
const LeaveOffBody = Schema.Struct({ taskId: ShortText, off: Schema.Boolean });

const done = (result: string) => json({ state: "ready", result });

const routes = (runtime: Runtime) => {
  const botClick = <S extends Schema.Top, E, R>(
    path: `/${string}`,
    body: S,
    handle: (
      project: Bot,
      body: S["Type"],
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    which: "bot" | "botOrPaused" = "bot",
  ) =>
    clickRoute(path, body, (sent) =>
      Effect.gen(function* () {
        const project = yield* botOf(runtime, which);
        return project === null ? notFound : yield* handle(project, sent);
      }),
    );
  return Layer.mergeAll(
    botRoute(runtime, "/api/peeps/bots/:projectId/activity", (project, query) =>
      runtime
        .activityOf(project, {
          before: cursor(query.get("before")),
          limit: cursor(query.get("limit")) ?? MAX_PAGE,
        })
        .pipe(
          Effect.map((found) => json({ state: "ready", ...found })),
          Effect.catchTags({ PeepsDatabaseError: unavailable }),
        ),
    ),
    botRoute(runtime, "/api/peeps/bots/:projectId/identity", (project) =>
      runtime.identityOf(project).pipe(Effect.map((found) => json({ state: "ready", ...found }))),
    ),
    botRoute(runtime, "/api/peeps/bots/:projectId/schedules", (project) =>
      runtime
        .schedulesOf(project)
        .pipe(Effect.map((schedules) => json({ state: "ready", schedules }))),
    ),
    botRoute(runtime, "/api/peeps/bots/:projectId/chats/:threadId/foreign", (project) =>
      Effect.gen(function* () {
        const { threadId } = yield* HttpRouter.params;
        if (threadId === undefined || threadId.length > 200) return notFound;
        const asked = yield* runtime.chatQuestion(project, ThreadId.make(threadId));
        return asked === null ? notFound : json({ state: "ready", ...asked.question });
      }),
    ),
    botClick("/api/peeps/bots/:projectId/confirm", ConfirmBody, (project, seen) =>
      runtime.confirmBot(project, seen).pipe(Effect.map(done)),
    ),
    clickRoute("/api/peeps/bots/:projectId/chats/:threadId/cover", CoverBody, ({ digest }) =>
      Effect.gen(function* () {
        const { threadId } = yield* HttpRouter.params;
        const project = yield* botOf(runtime);
        if (project === null || threadId === undefined || threadId.length > 200) return notFound;
        return done(yield* runtime.coverChat(project, ThreadId.make(threadId), digest));
      }),
    ),
    clickRoute("/api/peeps/schedules/:taskId/trust", TrustBody, ({ seen }) =>
      Effect.gen(function* () {
        const { taskId } = yield* HttpRouter.params;
        if (taskId === undefined || taskId.length > 300) return notFound;
        return done(yield* runtime.trustSchedule(taskId, seen));
      }),
    ),
    HttpRouter.add(
      "GET",
      "/api/peeps/bots",
      signedIn(
        runtime.limits.summary().pipe(
          Effect.map((bots) => json({ state: "ready", bots })),
          Effect.catchTags({ PeepsDatabaseError: unavailable }),
        ),
      ),
    ),
    botRoute(
      runtime,
      "/api/peeps/bots/:projectId/standing",
      (project) =>
        runtime.limits.standing(project).pipe(
          Effect.map((found) => json({ state: "ready", ...found })),
          Effect.catchTags({ PeepsDatabaseError: unavailable }),
        ),
      "botOrPaused",
    ),
    botClick("/api/peeps/bots/:projectId/preset", PresetBody, (project, sent) =>
      runtime
        .setPermissions(project, { preset: sent.preset }, sent.seen)
        .pipe(Effect.map((result) => json({ state: "ready", ...result }))),
    ),
    botClick("/api/peeps/bots/:projectId/policy", PolicyBody, (project, sent) =>
      runtime
        .setPermissions(project, { text: sent.text }, sent.seen)
        .pipe(Effect.map((result) => json({ state: "ready", ...result }))),
    ),
    botClick("/api/peeps/bots/:projectId/pause", Nothing, (project) =>
      runtime.limits.pause(project.id).pipe(Effect.as(done("ok"))),
    ),
    botClick(
      "/api/peeps/bots/:projectId/resume",
      Nothing,
      (project) => runtime.limits.resume(project.id).pipe(Effect.as(done("ok"))),
      "botOrPaused",
    ),
    botClick(
      "/api/peeps/bots/:projectId/leave-off",
      LeaveOffBody,
      (project, { taskId, off }) =>
        runtime.limits.leaveOff(project.id, taskId, off).pipe(Effect.as(done("ok"))),
      "botOrPaused",
    ),
    clickRoute("/api/peeps/pause-all", Nothing, () =>
      runtime.limits.pauseAll.pipe(
        Effect.map((count) => json({ state: "ready", result: "ok", count })),
      ),
    ),
    clickRoute("/api/peeps/resume-all", Nothing, () =>
      runtime.limits.resumeAll.pipe(
        Effect.map((count) => json({ state: "ready", result: "ok", count })),
      ),
    ),
    // A newer app asks this server for something it does not have: say so, not with the app's page.
    HttpRouter.add("GET", "/api/peeps/*", signedIn(Effect.succeed(notFound))),
    HttpRouter.add(
      "POST",
      "/api/peeps/*",
      requireOperator.pipe(
        Effect.matchEffect({
          onFailure: HttpServerRespondable.toResponse,
          onSuccess: () => Effect.succeed(notFound),
        }),
      ),
    ),
  );
};

export const layer = Layer.unwrap(Effect.map(PeepsRuntime, routes));
