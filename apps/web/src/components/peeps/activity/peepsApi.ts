import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import {
  createEnvironmentCommand,
  createEnvironmentQueryAtomFamily,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentAuthInvalidError, type ProjectId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { connectionAtomRuntime } from "../../../connection/runtime";

const ActivityItem = Schema.Struct({
  id: Schema.Number,
  at: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  kind: Schema.String,
  result: Schema.String,
});
export type ActivityItem = typeof ActivityItem.Type;

const Ours = { peeps: Schema.Literal(1) };

const Unavailable = Schema.Struct({
  ...Ours,
  state: Schema.Literal("unavailable"),
  reason: Schema.String,
});

export const ActivityAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    counts: Schema.Boolean,
    why: Schema.optional(Schema.NullOr(Schema.String)),
    items: Schema.Array(ActivityItem),
    next: Schema.NullOr(Schema.Number),
  }),
  Unavailable,
]);

const IdentityAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    counts: Schema.Boolean,
    why: Schema.optional(Schema.NullOr(Schema.String)),
    // Not from a server before bots were confirmed.
    folder: Schema.optional(Schema.String),
    path: Schema.optional(Schema.String),
    knownFolder: Schema.optional(Schema.NullOr(Schema.String)),
    chats: Schema.Array(
      Schema.Struct({
        threadId: Schema.String,
        counts: Schema.Boolean,
        why: Schema.NullOr(Schema.String),
        canAsk: Schema.optional(Schema.Boolean),
      }),
    ),
  }),
  Unavailable,
]);

const ChatAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    items: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        why: Schema.String,
        at: Schema.NullOr(Schema.String),
        from: Schema.String,
        bot: Schema.NullOr(Schema.String),
        name: Schema.NullOr(Schema.String),
        text: Schema.NullOr(Schema.String),
      }),
    ),
    digest: Schema.String,
    blocked: Schema.NullOr(Schema.String),
    why: Schema.NullOr(Schema.String),
  }),
  Unavailable,
]);
export type ChatQuestion = Extract<typeof ChatAnswer.Type, { readonly state: "ready" }>;

/** What the owner agrees to when they trust a schedule: T3's own fields, as the server compares them. */
export const ScheduleTerms = Schema.Struct({
  prompt: Schema.String,
  projectId: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  threadMode: Schema.String,
  runtimeMode: Schema.String,
  interactionMode: Schema.String,
  workspaceStrategy: Schema.Unknown,
  modelSelection: Schema.Unknown,
  schedule: Schema.Unknown,
});
export type ScheduleTerms = typeof ScheduleTerms.Type;

const SchedulesAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    schedules: Schema.Array(
      Schema.Struct({
        taskId: Schema.String,
        terms: ScheduleTerms,
        state: Schema.String,
        canBeTrusted: Schema.Boolean,
      }),
    ),
  }),
  Unavailable,
]);

const Pause = Schema.Struct({
  state: Schema.String,
  reason: Schema.String,
  count: Schema.NullOr(Schema.Number),
  at: Schema.String,
});
export type BotPause = typeof Pause.Type;

const BotsAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    bots: Schema.Array(
      Schema.Struct({
        projectId: Schema.String,
        title: Schema.String,
        outside: Schema.Boolean,
        preset: Schema.NullOr(Schema.String),
        mode: Schema.NullOr(Schema.String),
        paused: Schema.NullOr(Pause),
      }),
    ),
  }),
  Unavailable,
]);

const StandingAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    policy: Schema.NullOr(
      Schema.Struct({
        preset: Schema.String,
        mode: Schema.String,
        messages: Schema.String,
        schedules: Schema.String,
        turnsADay: Schema.Number,
      }),
    ),
    policyAt: Schema.NullOr(Schema.String),
    text: Schema.String,
    pause: Schema.NullOr(Pause),
    schedules: Schema.Array(
      Schema.Struct({
        taskId: Schema.String,
        title: Schema.String,
        was: Schema.String,
        missed: Schema.Boolean,
      }),
    ),
    turns: Schema.Struct({
      today: Schema.Number,
      limit: Schema.Number,
      from: Schema.Array(
        Schema.Struct({
          source: Schema.String,
          name: Schema.NullOr(Schema.String),
          count: Schema.Number,
        }),
      ),
    }),
  }),
  Unavailable,
]);
export type BotStanding = Extract<typeof StandingAnswer.Type, { readonly state: "ready" }>;

const DoneAnswer = Schema.Union([
  Schema.Struct({
    ...Ours,
    state: Schema.Literal("ready"),
    result: Schema.String,
    line: Schema.optional(Schema.Number),
    problem: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
  }),
  Unavailable,
]);
export type ClickAnswer = typeof DoneAnswer.Type | NoAnswer;

/** What a machine without (these) Peeps parts, or one that won't tell, comes down to. */
export type NoAnswer =
  | { readonly state: "older" }
  | { readonly state: "not-a-bot" }
  | { readonly state: "denied" };

const isOurs = Schema.is(Schema.Struct(Ours));
const decodeAuthInvalid = Schema.decodeUnknownEffect(EnvironmentAuthInvalidError);

/**
 * T3 answers unknown addresses with the app's own page and 200 (404 in development), so only JSON
 * that says it is Peeps' counts. Exported for its test.
 */
export const readAnswer = Effect.fn("peeps.readAnswer")(function* <A>(
  decode: (body: unknown) => Effect.Effect<A, Schema.SchemaError>,
  response: HttpClientResponse.HttpClientResponse,
) {
  if (response.status === 403) return { state: "denied" } as const satisfies NoAnswer;
  const isJson = (response.headers["content-type"] ?? "").includes("json");
  const body = isJson ? yield* response.json.pipe(Effect.orElseSucceed(() => null)) : null;
  if (response.status === 401) {
    // As a failure, so that a relay sign-in is renewed once and the request sent again.
    const refused = yield* decodeAuthInvalid(body).pipe(Effect.option);
    if (Option.isSome(refused)) return yield* refused.value;
    return { state: "denied" } as const satisfies NoAnswer;
  }
  // A server without the web app, such as a headless one, says so instead.
  if (response.status === 503 && (yield* response.text).startsWith("No static directory")) {
    return { state: "older" } as const satisfies NoAnswer;
  }
  if (response.status !== 200 && response.status !== 404) {
    yield* HttpClientResponse.filterStatusOk(response);
  }
  if (!isOurs(body)) return { state: "older" } as const satisfies NoAnswer;
  if (response.status === 404) return { state: "not-a-bot" } as const satisfies NoAnswer;
  return yield* decode(body);
});

const ask = <A>(
  path: string,
  decode: (body: unknown) => Effect.Effect<A, Schema.SchemaError>,
  body?: unknown,
) => {
  let address = "";
  const method = body === undefined ? "GET" : "POST";
  return executeConnectedEnvironmentHttpRequest({
    // Only for the machine's base address: the request below is ours, the sign-in is T3's, so a
    // cookie, a paired machine's token and a relay sign-in all work. The address that is signed has
    // to be the one that is asked.
    group: "projects",
    method,
    url: (urls) => {
      address = new URL(path, urls.snapshot()).toString();
      return address;
    },
    timeoutMs: 15_000,
    // The sign-in is for this machine, not for wherever it might send us.
    requestInit: { redirect: "error" },
    request: ({ headers }) =>
      Effect.flatMap(HttpClient.HttpClient, (http) => {
        const request = HttpClientRequest.make(method)(address, { headers: { ...headers } });
        return http.execute(
          body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body),
        );
      }).pipe(Effect.flatMap((response) => readAnswer(decode, response))),
  });
};

const botPath = (projectId: ProjectId, part: string) =>
  `/api/peeps/bots/${encodeURIComponent(projectId)}/${part}`;

const chatPath = (projectId: ProjectId, threadId: ThreadId, part: string) =>
  botPath(projectId, `chats/${encodeURIComponent(threadId)}/${part}`);

const PAGE = 100;

export const botActivityQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:bot-activity",
  staleTimeMs: 5_000,
  // Only while the tab is open.
  refreshIntervalMs: 15_000,
  execute: (input: { readonly projectId: ProjectId; readonly before: number | null }) =>
    ask(
      `${botPath(input.projectId, "activity")}?limit=${PAGE}${input.before === null ? "" : `&before=${input.before}`}`,
      Schema.decodeUnknownEffect(ActivityAnswer),
    ),
});

export const botIdentityQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:bot-identity",
  staleTimeMs: 5_000,
  execute: (input: { readonly projectId: ProjectId }) =>
    ask(botPath(input.projectId, "identity"), Schema.decodeUnknownEffect(IdentityAnswer)),
});

/** What others wrote into a chat that the owner has not agreed to. */
export const chatForeignQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:chat-foreign",
  staleTimeMs: 5_000,
  // Only while the chat or its question is on screen.
  refreshIntervalMs: 60_000,
  execute: (input: { readonly projectId: ProjectId; readonly threadId: ThreadId }) =>
    ask(
      chatPath(input.projectId, input.threadId, "foreign"),
      Schema.decodeUnknownEffect(ChatAnswer),
    ),
});

export const botSchedulesQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:bot-schedules",
  staleTimeMs: 2_000,
  refreshIntervalMs: 30_000,
  execute: (input: { readonly projectId: ProjectId }) =>
    ask(botPath(input.projectId, "schedules"), Schema.decodeUnknownEffect(SchedulesAnswer)),
});

const decodeDone = Schema.decodeUnknownEffect(DoneAnswer);

export const confirmBotCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "peeps:confirm-bot",
  execute: (input: {
    readonly projectId: ProjectId;
    readonly folder: string;
    readonly known: string | null;
  }) =>
    ask(botPath(input.projectId, "confirm"), decodeDone, {
      folder: input.folder,
      known: input.known,
    }),
});

export const coverChatCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "peeps:cover-chat",
  execute: (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly digest: string;
  }) =>
    ask(chatPath(input.projectId, input.threadId, "cover"), decodeDone, { digest: input.digest }),
});

export const trustScheduleCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "peeps:trust-schedule",
  execute: (input: { readonly taskId: string; readonly seen: ScheduleTerms }) =>
    ask(`/api/peeps/schedules/${encodeURIComponent(input.taskId)}/trust`, decodeDone, {
      seen: input.seen,
    }),
});

/** What a click came to: the server's own word, or that it could not be asked. */
export const clickResult = (result: AtomCommandResult<ClickAnswer, unknown>): string =>
  result._tag === "Failure"
    ? "failed"
    : result.value.state === "ready"
      ? result.value.result
      : result.value.state;

/** Every bot of a machine: whether it is paused, and its preset. One call for the whole sidebar. */
export const botsSummaryQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:bots",
  staleTimeMs: 5_000,
  refreshIntervalMs: 30_000,
  execute: (_: Record<string, never>) =>
    ask("/api/peeps/bots", Schema.decodeUnknownEffect(BotsAnswer)),
});

export const botStandingQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:bot-standing",
  staleTimeMs: 2_000,
  refreshIntervalMs: 15_000,
  execute: (input: { readonly projectId: ProjectId }) =>
    ask(botPath(input.projectId, "standing"), Schema.decodeUnknownEffect(StandingAnswer)),
});

type BotClick =
  | { readonly click: "pause" | "resume" }
  | { readonly click: "preset"; readonly preset: string; readonly seen: string | null }
  | { readonly click: "policy"; readonly text: string; readonly seen: string | null }
  | { readonly click: "leave-off"; readonly taskId: string; readonly off: boolean };

/** One of the owner's clicks on a bot's permissions or pause. */
export const botClickCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "peeps:bot-click",
  execute: ({ projectId, click, ...body }: { readonly projectId: ProjectId } & BotClick) =>
    ask(botPath(projectId, click), decodeDone, body),
});

export const allBotsCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "peeps:all-bots",
  execute: (click: "pause-all" | "resume-all") => ask(`/api/peeps/${click}`, decodeDone, {}),
});
