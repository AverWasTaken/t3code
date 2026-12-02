import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";

import { MAX_PAGE } from "./audit.ts";
import type { PeepsDatabaseError } from "./database.ts";
import { PeepsRuntime } from "./runtime.ts";
import { requireReader } from "./upstream.ts";

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

/** `peeps` marks an answer as ours: an older server sends the app's page for unknown addresses. */
const json = (body: Record<string, unknown>, status = 200) =>
  HttpServerResponse.jsonUnsafe({ peeps: 1, ...body }, { status, headers: HEADERS });

const notFound = json({ error: "not_found" }, 404);

const cursor = (text: string | null) =>
  text !== null && /^\d{1,15}$/.test(text) ? Number(text) : null;

const signedIn = <E, R>(handle: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  requireReader.pipe(
    Effect.matchEffect({
      onFailure: HttpServerRespondable.toResponse,
      onSuccess: () => handle,
    }),
  );

type Runtime = PeepsRuntime["Service"];

/** A bot's page. Reading it never writes, so it can't be used to make a project known to Peeps. */
const botRoute = <E>(
  runtime: Runtime,
  path: `/${string}`,
  handle: (
    project: Parameters<Runtime["identityOf"]>[0],
    query: URLSearchParams,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E>,
) =>
  HttpRouter.add(
    "GET",
    path,
    signedIn(
      Effect.gen(function* () {
        const { projectId } = yield* HttpRouter.params;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const project =
          projectId === undefined || projectId.length > 200 ? null : yield* runtime.bot(projectId);
        if (project === null) return notFound;
        return yield* handle(project, new URLSearchParams(request.url.split("?", 2)[1] ?? ""));
      }).pipe(
        // Why it failed is in the server's log; the page only needs to know that it did.
        Effect.catchCause((cause) =>
          Effect.logWarning("peeps request failed", { cause }).pipe(
            Effect.as(json({ state: "unavailable", reason: "failed" })),
          ),
        ),
      ),
    ),
  );

const unavailable = (error: PeepsDatabaseError) =>
  Effect.succeed(json({ state: "unavailable", reason: error.problem }));

const routes = (runtime: Runtime) =>
  Layer.mergeAll(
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
    // A newer app asks this server for something it does not have: say so, not with the app's page.
    HttpRouter.add("GET", "/api/peeps/*", signedIn(Effect.succeed(notFound))),
  );

export const layer = Layer.unwrap(Effect.map(PeepsRuntime, routes));
