import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthEnvironmentScope,
  AuthOrchestrationReadScope,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Api from "./api.ts";
import { PeepsDatabaseError } from "./database.ts";
import { PeepsRuntime } from "./runtime.ts";

const project = {
  id: ProjectId.make("project:pip"),
  title: "Pip",
  workspaceRoot: "/home/a/.peeps/bots/pip",
  archived: false,
  deleted: false,
};
const asked: string[] = [];
const clicks: string[] = [];
let database: "ready" | "newer" = "ready";
const clicked = (what: string) =>
  Effect.sync(() => {
    clicks.push(what);
    return { result: "ok" } as const;
  });
const limits = {
  pause: (id: string) => clicked(`pause ${id}`),
  resume: (id: string) => clicked(`resume ${id}`),
  leaveOff: (id: string, taskId: string) => clicked(`leave ${id} ${taskId}`),
  pauseAll: Effect.suspend(() => clicked("pause all")),
  resumeAll: Effect.suspend(() => clicked("resume all")),
  summary: () => Effect.succeed([]),
  standing: () => Effect.succeed({}),
} as unknown as PeepsRuntime["Service"]["limits"];
const layerRuntime = Layer.mock(PeepsRuntime)({
  limits,
  botOrPaused: (id) => Effect.succeed(id === project.id ? project : null),
  bot: (id) => Effect.succeed(id === project.id ? project : null),
  activityOf: (_, options) =>
    Effect.suspend(() => {
      asked.push(JSON.stringify(options));
      return database === "ready"
        ? Effect.succeed({ items: [], next: null, counts: true, why: null })
        : Effect.fail(new PeepsDatabaseError({ problem: "newer", detail: "/home/a secret path" }));
    }),
  identityOf: () =>
    Effect.succeed({
      counts: true,
      why: null,
      folder: "pip",
      path: "/home/a/.peeps/bots/pip",
      knownFolder: "pip",
      chats: [{ threadId: ThreadId.make("thread:1"), counts: true, why: null, canAsk: false }],
    }),
});

const layerClicks = Layer.mock(PeepsRuntime)({
  limits,
  botOrPaused: (id) => Effect.succeed(id === project.id ? project : null),
  setPermissions: (_, wanted) => clicked(`permissions ${JSON.stringify(wanted)}`),
  bot: (id) => Effect.succeed(id === project.id ? project : null),
  confirmBot: (_, seen) =>
    Effect.sync(() => {
      clicks.push(`confirm ${JSON.stringify(seen)}`);
      return "ok" as const;
    }),
  coverChat: (_, threadId, digest) =>
    Effect.sync(() => {
      clicks.push(`cover ${threadId} ${digest}`);
      return "ok" as const;
    }),
  trustSchedule: (taskId, seen) =>
    Effect.sync(() => {
      clicks.push(`trust ${taskId} ${seen.prompt}`);
      return "ok" as const;
    }),
});

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "peeps-api-" });
const layerAuth = EnvironmentAuth.layer.pipe(
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(layerConfig),
);
const layerPlatform = HttpPlatform.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.provideMerge(Etag.layerWeak),
);

const PATH = `/api/peeps/bots/${encodeURIComponent(project.id)}`;

/** The real sign-in, the real routes, over real requests. */
const withRoutes = <A>(
  use: (input: {
    readonly get: (path: string, headers?: Record<string, string>) => Promise<Response>;
    readonly post: (
      path: string,
      body: string,
      headers?: Record<string, string>,
    ) => Promise<Response>;
    readonly auth: EnvironmentAuth.EnvironmentAuth["Service"];
    readonly token: (scopes?: readonly AuthEnvironmentScope[]) => Effect.Effect<string>;
  }) => Effect.Effect<A>,
  layerPeeps: Layer.Layer<PeepsRuntime> = layerRuntime,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const context = yield* Layer.build(
        layerAuth.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
      );
      const auth = Context.get(context, EnvironmentAuth.EnvironmentAuth);
      const web = HttpRouter.toWebHandler(
        Api.layer.pipe(
          Layer.provide(layerPeeps),
          Layer.provideMerge(Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth)),
          Layer.provideMerge(layerPlatform),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()));
      return yield* use({
        auth,
        get: (path, headers = {}) =>
          web.handler(
            new Request(`http://127.0.0.1${path}`, { headers }),
            Context.make(EnvironmentAuth.EnvironmentAuth, auth) as never,
          ),
        post: (path, body, headers = {}) =>
          web.handler(
            new Request(`http://127.0.0.1${path}`, {
              method: "POST",
              body,
              headers: { "content-type": "application/json", ...headers },
            }),
            Context.make(EnvironmentAuth.EnvironmentAuth, auth) as never,
          ),
        token: (scopes) =>
          auth.issueSession(scopes === undefined ? {} : { scopes }).pipe(
            Effect.map((session) => session.token),
            Effect.orDie,
          ),
      });
    }),
  );

it.live("every route needs a sign-in, and one that may read", () =>
  withRoutes(({ get, token, auth }) =>
    Effect.gen(function* () {
      const reader = yield* token([AuthOrchestrationReadScope]);
      const weak = yield* token(["relay:read"]);
      const agent = yield* auth
        .issueMcpClientSession({
          label: "agent",
          access: "full-access",
          peerLink: false,
          client: { deviceType: "unknown" } as never,
        })
        .pipe(Effect.orDie);
      const link = yield* auth
        .issueMcpClientSession({
          label: "link",
          access: "full-access",
          peerLink: true,
          client: { deviceType: "unknown" } as never,
        })
        .pipe(Effect.orDie);
      for (const path of [
        `${PATH}/activity`,
        `${PATH}/identity`,
        `${PATH}/standing`,
        "/api/peeps/bots",
        "/api/peeps/anything",
        "/api/peeps/",
      ]) {
        const status = (headers?: Record<string, string>) =>
          Effect.promise(async () => (await get(path, headers)).status);
        const bearer = (value: string) => ({ authorization: `Bearer ${value}` });
        assert.equal(yield* status(), 401, path);
        assert.equal(yield* status(bearer("nonsense")), 401, path);
        assert.equal(yield* status(bearer(weak)), 403, path);
        assert.equal(yield* status(bearer(agent.token)), 401, path);
        assert.equal(yield* status(bearer(link.token)), 401, path);
        // A token in the address is never read.
        const inAddress = yield* Effect.promise(
          async () => (await get(`${path}?token=${reader}&access_token=${reader}`)).status,
        );
        assert.equal(inAddress, 401, path);
        assert.include([200, 404], yield* status(bearer(reader)), path);
      }
    }),
  ),
);

it.live("a cookie counts from the app's own origin only", () =>
  withRoutes(({ get, auth, token }) =>
    Effect.gen(function* () {
      const session = yield* token();
      const { sessionCookieName } = yield* auth.getDescriptor();
      const status = (headers: Record<string, string>) =>
        Effect.promise(
          async () =>
            (
              await get(`${PATH}/activity`, {
                host: "127.0.0.1",
                cookie: `${sessionCookieName}=${session}`,
                ...headers,
              })
            ).status,
        );
      assert.equal(yield* status({}), 200);
      assert.equal(yield* status({ origin: "http://127.0.0.1" }), 200);
      assert.equal(yield* status({ origin: "https://evil.example" }), 401);
      assert.equal(yield* status({ origin: "null" }), 401);
    }),
  ),
);

it.live("answers for bots only, never cached, and says nothing about the machine", () =>
  withRoutes(({ get, token }) =>
    Effect.gen(function* () {
      const headers = { authorization: `Bearer ${yield* token()}` };
      const ask = (path: string) => Effect.promise(() => get(path, headers));
      const body = (response: Response) => Effect.promise(() => response.json());

      const ready = yield* ask(`${PATH}/activity?limit=5&before=12`);
      assert.equal(ready.status, 200);
      assert.equal(ready.headers.get("cache-control"), "no-store");
      assert.equal(ready.headers.get("x-content-type-options"), "nosniff");
      assert.deepEqual(yield* body(ready), {
        peeps: 1,
        state: "ready",
        items: [],
        next: null,
        counts: true,
        why: null,
      });
      assert.equal(asked.at(-1), JSON.stringify({ before: 12, limit: 5 }));
      yield* ask(`${PATH}/activity?limit=1e9&before='%3BDROP%20TABLE%20audit`);
      assert.equal(asked.at(-1), JSON.stringify({ before: null, limit: 100 }));

      assert.deepEqual(yield* body(yield* ask(`${PATH}/identity`)), {
        peeps: 1,
        state: "ready",
        counts: true,
        why: null,
        folder: "pip",
        path: "/home/a/.peeps/bots/pip",
        knownFolder: "pip",
        chats: [{ threadId: "thread:1", counts: true, why: null, canAsk: false }],
      });
      for (const path of [
        "/api/peeps/bots/project%3Aother/activity",
        "/api/peeps/bots/..%2F..%2Fetc/identity",
        "/api/peeps/new-thing",
      ]) {
        const missing = yield* ask(path);
        assert.equal(missing.status, 404, path);
        assert.deepEqual(yield* body(missing), { peeps: 1, error: "not_found" });
      }

      database = "newer";
      const newer = yield* body(yield* ask(`${PATH}/activity`));
      database = "ready";
      assert.deepEqual(newer, { peeps: 1, state: "unavailable", reason: "newer" });
    }),
  ),
);

const SEEN = {
  prompt: "check my PRs",
  projectId: project.id,
  threadId: null,
  threadMode: "new_thread",
  runtimeMode: "auto",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5" },
  schedule: { type: "interval", everyMs: 60_000 },
};
const CLICKS = [
  [`${PATH}/confirm`, { folder: "pip", known: null }],
  [`${PATH}/preset`, { preset: "careful", seen: null }],
  [`${PATH}/policy`, { text: "x", seen: null }],
  [`${PATH}/pause`, {}],
  [`${PATH}/resume`, {}],
  [`${PATH}/leave-off`, { taskId: "scheduled-task:1", off: true }],
  ["/api/peeps/pause-all", {}],
  ["/api/peeps/resume-all", {}],
  [`${PATH}/chats/thread%3A1/cover`, { digest: "abc" }],
  ["/api/peeps/schedules/scheduled-task%3A1/trust", { seen: SEEN }],
] as const;

it.live("a click needs a session that may act, its own origin and JSON", () =>
  withRoutes(
    ({ post, auth, token }) =>
      Effect.gen(function* () {
        const owner = yield* token();
        const reader = yield* token([AuthOrchestrationReadScope]);
        const weak = yield* token(["relay:read"]);
        const mcp = (peerLink: boolean) =>
          auth
            .issueMcpClientSession({
              label: "agent",
              access: "full-access",
              peerLink,
              client: { deviceType: "unknown" } as never,
            })
            .pipe(
              Effect.orDie,
              Effect.map(({ token: value }) => value),
            );
        const agent = yield* mcp(false);
        const link = yield* mcp(true);
        const { sessionCookieName } = yield* auth.getDescriptor();
        const bearer = (value: string) => ({ authorization: `Bearer ${value}` });
        const cookie = { host: "127.0.0.1", cookie: `${sessionCookieName}=${owner}` };
        for (const [path, sent] of CLICKS) {
          const body = JSON.stringify(sent);
          const status = (headers: Record<string, string>, text = body) =>
            Effect.promise(async () => (await post(path, text, headers)).status);
          assert.equal(yield* status({}), 401, path);
          assert.equal(yield* status(bearer("nonsense")), 401, path);
          assert.equal(yield* status(bearer(agent)), 401, path);
          assert.equal(yield* status(bearer(link)), 401, path);
          assert.equal(yield* status(bearer(weak)), 403, path);
          assert.equal(yield* status(bearer(reader)), 403, "may look, may not click");
          assert.equal(yield* status({ ...cookie, origin: "https://evil.example" }), 401, path);
          assert.equal(yield* status({ ...cookie, origin: "null" }), 401, path);
          const form = { ...bearer(owner), "content-type": "text/plain" };
          assert.equal(yield* status(form), 400, "another site's form");
          assert.equal(yield* status(bearer(owner), "{"), 400, path);
          if (body !== "{}") assert.equal(yield* status(bearer(owner), "{}"), 400, path);
          assert.equal(yield* status(bearer(owner), `{"x":"${"x".repeat(600_000)}"}`), 400, path);
          assert.lengthOf(clicks, 0, "nothing got through");
          assert.equal(yield* status(bearer(owner)), 200, path);
          assert.equal(yield* status({ ...cookie, origin: "http://127.0.0.1" }), 200, path);
          assert.lengthOf(clicks.splice(0), 2);
        }
        const other = yield* Effect.promise(
          async () =>
            (
              await post(
                "/api/peeps/bots/project%3Aother/confirm",
                JSON.stringify({ folder: "pip", known: null }),
                bearer(owner),
              )
            ).status,
        );
        assert.equal(other, 404);
      }),
    layerClicks,
  ),
);
