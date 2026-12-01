/**
 * Typed client for the parts of Composio's v3.1 REST API that Peeps needs, signed with the
 * user's own project API key (`x-api-key`). It never logs, returns, or embeds the key in errors.
 */
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { matchAllowlist, toolAccessKind, type ComposioAllowlist } from "./allowlist.ts";
import { makeCachedValue, toToolkit, type CachedValue } from "./catalog.ts";
import {
  type ComposioApiError,
  ComposioInvalidKeyError,
  ComposioRateLimitedError,
  ComposioRequestError,
  ComposioResponseError,
  ComposioToolNotAllowedError,
  ComposioUnreachableError,
} from "./errors.ts";
import {
  CategoryJson,
  ConnectedAccountJson,
  DeleteJson,
  ErrorBodyJson,
  ExecuteJson,
  LinkJson,
  Page,
  SessionJson,
  ToolJson,
  ToolkitJson,
  type ConnectedAccount,
  type ConnectLink,
  type Tool,
  type ToolExecution,
  type Toolkit,
  type ToolkitCategory,
} from "./schemas.ts";

export const DEFAULT_BASE_URL = "https://backend.composio.dev/api/v3.1";
const REQUEST_TIMEOUT = "30 seconds";
const MAX_PAGES = 20;
const TOOLKIT_PAGE = 1000;
const ACCOUNT_PAGE = 200;
const TOOL_PAGE = 200;

const decodeErrorBody = Schema.decodeUnknownOption(Schema.fromJsonString(ErrorBodyJson));
const ToolkitPage = Page(ToolkitJson);
const CategoryPage = Page(CategoryJson);
const AccountPage = Page(ConnectedAccountJson);
const ToolPage = Page(ToolJson);

type Query = Readonly<
  Record<string, string | number | boolean | ReadonlyArray<string> | undefined>
>;

export interface ComposioClientOptions {
  readonly apiKey: Redacted.Redacted<string>;
  readonly baseUrl?: string;
  /** Shared across clients so a client built per request keeps the catalog; keyed per key. */
  readonly toolkitCache?: CachedValue<ReadonlyArray<Toolkit>, ComposioApiError>;
}

export interface ListToolsOptions {
  readonly toolkitSlugs?: ReadonlyArray<string>;
  readonly toolSlugs?: ReadonlyArray<string>;
  readonly query?: string;
  /** Most tools to return; at most 1000. */
  readonly limit?: number;
}

export interface ExecuteToolOptions {
  readonly userId: string;
  readonly toolSlug: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly connectedAccountId?: string;
  readonly version?: string;
}

export interface ComposioClient {
  /** The cheapest authenticated call (`GET /toolkits?limit=1`); fails with `ComposioInvalidKeyError`. */
  readonly validateKey: Effect.Effect<void, ComposioApiError>;
  readonly listCategories: Effect.Effect<ReadonlyArray<ToolkitCategory>, ComposioApiError>;
  /** Every toolkit, cached per key (6 h by default). */
  readonly listToolkits: Effect.Effect<ReadonlyArray<Toolkit>, ComposioApiError>;
  readonly refreshToolkits: Effect.Effect<ReadonlyArray<Toolkit>, ComposioApiError>;
  readonly listConnectedAccounts: (options: {
    readonly userId: string;
    readonly toolkitSlugs?: ReadonlyArray<string>;
  }) => Effect.Effect<ReadonlyArray<ConnectedAccount>, ComposioApiError>;
  readonly getConnectedAccount: (id: string) => Effect.Effect<ConnectedAccount, ComposioApiError>;
  /** `revoke` also asks the app to revoke the token, where the toolkit supports it. */
  readonly deleteConnectedAccount: (
    id: string,
    options?: { readonly revoke?: boolean },
  ) => Effect.Effect<void, ComposioApiError>;
  /**
   * A Composio-hosted page that signs the user in (OAuth) or asks for the app's API key. Poll
   * `getConnectedAccount` until `ACTIVE`; an unfinished link expires after about 10 minutes.
   */
  readonly startConnectLink: (options: {
    readonly userId: string;
    readonly toolkitSlug: string;
    readonly callbackUrl?: string;
    readonly alias?: string;
  }) => Effect.Effect<ConnectLink, ComposioApiError>;
  readonly listTools: (
    options: ListToolsOptions,
  ) => Effect.Effect<ReadonlyArray<Tool>, ComposioApiError>;
  /** Tools a bot's allowlist permits (connection state is applied by `usableTools`). */
  readonly toolsForAllowlist: (
    allowlist: ComposioAllowlist,
    options?: { readonly query?: string; readonly limit?: number },
  ) => Effect.Effect<ReadonlyArray<Tool>, ComposioApiError>;
  /** Runs a tool with no allowlist check. The proxy uses `executeAllowedTool`. */
  readonly executeTool: (
    options: ExecuteToolOptions,
  ) => Effect.Effect<ToolExecution, ComposioApiError>;
  /** Looks the tool up itself (never trusting a caller's toolkit), then checks the allowlist. */
  readonly executeAllowedTool: (
    allowlist: ComposioAllowlist,
    options: ExecuteToolOptions,
  ) => Effect.Effect<ToolExecution, ComposioApiError | ComposioToolNotAllowedError>;
}

/**
 * FNV-1a (64-bit) of the key, only to tell keys apart in an in-memory cache without keeping the
 * key there. Not a security boundary.
 */
export const keyFingerprint = (apiKey: Redacted.Redacted<string>): string => {
  let hash = 0xcbf29ce484222325n;
  for (const char of Redacted.value(apiKey)) {
    hash ^= BigInt(char.codePointAt(0) ?? 0);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
};

const toAccount = (json: ConnectedAccountJson): ConnectedAccount => ({
  id: json.id,
  toolkitSlug: json.toolkit.slug,
  status: json.status,
  statusReason: json.status_reason ?? null,
  alias: json.alias ?? null,
  disabled: json.is_disabled === true || json.auth_config?.is_disabled === true,
  createdAt: json.created_at ?? null,
});

const toTool = (json: ToolJson): Tool => {
  const tags = json.tags ?? [];
  return {
    slug: json.slug,
    name: json.name ?? json.slug,
    description: json.description ?? "",
    toolkitSlug: json.toolkit.slug,
    inputSchema: json.input_parameters ?? { type: "object", properties: {} },
    tags,
    noAuth: json.no_auth === true,
    access: toolAccessKind(tags),
  };
};

const retryAfterSeconds = (header: string | undefined): number | undefined => {
  if (header === undefined) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
};

export const make = Effect.fn("ComposioClient.make")(function* (options: ComposioClientOptions) {
  const httpClient = yield* HttpClient.HttpClient;
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const fingerprint = keyFingerprint(options.apiKey);
  const toolkitCache =
    options.toolkitCache ?? (yield* makeCachedValue<ReadonlyArray<Toolkit>, ComposioApiError>());

  const scrub = (text: string) => text.split(Redacted.value(options.apiKey)).join("****");

  const refusal = Effect.fn("ComposioClient.refusal")(function* (
    operation: string,
    response: HttpClientResponse.HttpClientResponse,
  ): Effect.fn.Return<never, ComposioApiError> {
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const error = Option.getOrUndefined(decodeErrorBody(body))?.error;
    const slug = error?.slug ?? undefined;
    if (response.status === 401) {
      return yield* new ComposioInvalidKeyError(slug === undefined ? {} : { slug });
    }
    if (response.status === 429) {
      const retry = retryAfterSeconds(response.headers["retry-after"]);
      return yield* new ComposioRateLimitedError(
        retry === undefined ? {} : { retryAfterSeconds: retry },
      );
    }
    const detail = error?.message ?? undefined;
    return yield* new ComposioRequestError({
      operation,
      status: response.status,
      ...(slug === undefined ? {} : { slug }),
      ...(detail === undefined ? {} : { detail: scrub(detail).slice(0, 500) }),
    });
  });

  const send = Effect.fn("ComposioClient.send")(function* <S extends Schema.Top>(
    operation: string,
    schema: S,
    request: {
      readonly method: "GET" | "POST" | "DELETE";
      readonly path: string;
      readonly query?: Query;
      readonly body?: unknown;
    },
  ): Effect.fn.Return<S["Type"], ComposioApiError, S["DecodingServices"]> {
    yield* Effect.annotateCurrentSpan({ "composio.operation": operation });
    const urlParams = Object.entries(request.query ?? {}).flatMap(([key, value]) => {
      if (value === undefined) return [];
      if (Array.isArray(value)) return value.map((item) => [key, item] as const);
      return [[key, String(value)] as const];
    });
    const base = HttpClientRequest.make(request.method)(`${baseUrl}${request.path}`, {
      urlParams,
    }).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeader("x-api-key", Redacted.value(options.apiKey)),
    );
    const unreachable = (cause: unknown) => new ComposioUnreachableError({ operation, cause });
    return yield* Effect.gen(function* () {
      const response = yield* httpClient
        .execute(
          request.body === undefined
            ? base
            : base.pipe(HttpClientRequest.bodyJsonUnsafe(request.body)),
        )
        .pipe(Effect.mapError(unreachable));
      if (response.status < 200 || response.status >= 300) {
        return yield* refusal(operation, response);
      }
      return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.mapError((cause) => new ComposioResponseError({ operation, cause })),
      );
    }).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((error) => (Cause.isTimeoutError(error) ? unreachable(error) : error)),
    );
  });

  /** Follows `next_cursor` until it is empty, repeats, or the page cap is hit. */
  const paged = Effect.fn("ComposioClient.paged")(function* <A>(
    read: (
      cursor: string | undefined,
    ) => Effect.Effect<
      { readonly items: ReadonlyArray<A>; readonly next_cursor?: string | null | undefined },
      ComposioApiError
    >,
    maxItems = Number.POSITIVE_INFINITY,
  ): Effect.fn.Return<ReadonlyArray<A>, ComposioApiError> {
    const items: A[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && items.length < maxItems; page += 1) {
      const result = yield* read(cursor);
      items.push(...result.items);
      const next = result.next_cursor ?? undefined;
      if (next === undefined || next.length === 0 || next === cursor) break;
      cursor = next;
    }
    return items.slice(0, maxItems);
  });

  const loadToolkits = paged((cursor) =>
    send("list toolkits", ToolkitPage, {
      method: "GET",
      path: "/toolkits",
      query: { limit: TOOLKIT_PAGE, cursor, sort_by: "usage" },
    }),
  ).pipe(Effect.map((items) => items.filter((json) => json.deprecated !== true).map(toToolkit)));

  const getConnectedAccount = (id: string) =>
    send("read connected account", ConnectedAccountJson, {
      method: "GET",
      path: `/connected_accounts/${encodeURIComponent(id)}`,
    }).pipe(Effect.map(toAccount));

  const listTools = (listOptions: ListToolsOptions) => {
    const limit = Math.min(Math.max(1, listOptions.limit ?? 1000), 1000);
    return paged(
      (cursor) =>
        send("list tools", ToolPage, {
          method: "GET",
          path: "/tools",
          query: {
            toolkit_slug: listOptions.toolkitSlugs?.join(","),
            tool_slugs: listOptions.toolSlugs?.join(","),
            query: listOptions.query,
            limit: Math.min(limit, TOOL_PAGE),
            cursor,
          },
        }),
      limit,
    ).pipe(Effect.map((items) => items.filter((json) => json.is_deprecated !== true).map(toTool)));
  };

  // A fresh session per link: one cheap call, and nothing stale to renew (what an expired
  // session returns is undocumented).
  const createSession = (userId: string) =>
    send("create session", SessionJson, {
      method: "POST",
      path: "/tool_router/session",
      body: { user_id: userId },
    }).pipe(Effect.map((created) => created.session_id));

  const executeTool = (execute: ExecuteToolOptions) =>
    send("run tool", ExecuteJson, {
      method: "POST",
      path: `/tools/execute/${encodeURIComponent(execute.toolSlug)}`,
      body: {
        user_id: execute.userId,
        arguments: execute.arguments,
        ...(execute.connectedAccountId === undefined
          ? {}
          : { connected_account_id: execute.connectedAccountId }),
        ...(execute.version === undefined ? {} : { version: execute.version }),
      },
    }).pipe(
      Effect.map((json): ToolExecution => ({
        successful: json.successful,
        data: json.data ?? null,
        error: json.error ?? null,
        logId: json.log_id ?? null,
      })),
    );

  const client: ComposioClient = {
    validateKey: send("check key", ToolkitPage, {
      method: "GET",
      path: "/toolkits",
      query: { limit: 1 },
    }).pipe(Effect.asVoid),
    listCategories: paged((cursor) =>
      send("list categories", CategoryPage, {
        method: "GET",
        path: "/toolkits/categories",
        query: { cursor },
      }),
    ),
    listToolkits: toolkitCache.get(fingerprint, loadToolkits),
    refreshToolkits: toolkitCache.invalidate.pipe(
      Effect.flatMap(() => toolkitCache.get(fingerprint, loadToolkits)),
    ),
    listConnectedAccounts: ({ userId, toolkitSlugs }) =>
      paged((cursor) =>
        send("list connected accounts", AccountPage, {
          method: "GET",
          path: "/connected_accounts",
          query: {
            user_ids: [userId],
            toolkit_slugs: toolkitSlugs,
            limit: ACCOUNT_PAGE,
            cursor,
          },
        }),
      ).pipe(Effect.map((items) => items.map(toAccount))),
    getConnectedAccount,
    deleteConnectedAccount: (id, deleteOptions) =>
      send("delete connected account", DeleteJson, {
        method: "DELETE",
        path: `/connected_accounts/${encodeURIComponent(id)}`,
        query: { revoke_on_delete: deleteOptions?.revoke === true ? true : undefined },
      }).pipe(Effect.asVoid),
    startConnectLink: ({ userId, toolkitSlug, callbackUrl, alias }) =>
      createSession(userId).pipe(
        Effect.flatMap((sessionId) =>
          send("start connect link", LinkJson, {
            method: "POST",
            path: `/tool_router/session/${encodeURIComponent(sessionId)}/link`,
            body: {
              toolkit: toolkitSlug,
              ...(callbackUrl === undefined ? {} : { callback_url: callbackUrl }),
              ...(alias === undefined ? {} : { alias }),
            },
          }),
        ),
        Effect.map((json): ConnectLink => ({
          redirectUrl: json.redirect_url,
          connectedAccountId: json.connected_account_id ?? null,
          expiresAt: json.expires_at ?? null,
        })),
      ),
    listTools,
    toolsForAllowlist: Effect.fn("ComposioClient.toolsForAllowlist")(function* (
      allowlist: ComposioAllowlist,
      listOptions?: { readonly query?: string; readonly limit?: number },
    ): Effect.fn.Return<ReadonlyArray<Tool>, ComposioApiError> {
      const matcher = matchAllowlist(allowlist);
      if (matcher.isEmpty) return [];
      const limit = listOptions?.limit ?? 1000;
      const query = listOptions?.query;
      const noTools: Effect.Effect<ReadonlyArray<Tool>> = Effect.succeed([]);
      const fromApps =
        matcher.apps.length === 0
          ? noTools
          : listTools({
              toolkitSlugs: matcher.apps,
              limit,
              ...(query === undefined ? {} : { query }),
            });
      // `tool_slugs` overrides every other filter, so single tools are a second request.
      const singles =
        matcher.singleTools.length === 0
          ? noTools
          : listTools({ toolSlugs: matcher.singleTools, limit });
      const [appTools, singleTools] = yield* Effect.all([fromApps, singles], { concurrency: 2 });
      const seen = new Set<string>();
      const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      return [...appTools, ...singleTools]
        .filter((tool) => matcher.isAllowed(tool))
        .filter((tool) => {
          if (seen.has(tool.slug)) return false;
          seen.add(tool.slug);
          return true;
        })
        .filter((tool) =>
          words.every((word) =>
            `${tool.slug} ${tool.name} ${tool.description}`.toLowerCase().includes(word),
          ),
        )
        .slice(0, limit);
    }),
    executeTool,
    executeAllowedTool: Effect.fn("ComposioClient.executeAllowedTool")(function* (
      allowlist: ComposioAllowlist,
      execute: ExecuteToolOptions,
    ): Effect.fn.Return<ToolExecution, ComposioApiError | ComposioToolNotAllowedError> {
      const tools = yield* listTools({ toolSlugs: [execute.toolSlug], limit: 1 });
      const tool = tools.find(
        (candidate) => candidate.slug.toLowerCase() === execute.toolSlug.toLowerCase(),
      );
      if (tool === undefined || !matchAllowlist(allowlist).isAllowed(tool)) {
        return yield* new ComposioToolNotAllowedError({ toolSlug: execute.toolSlug });
      }
      return yield* executeTool({ ...execute, toolSlug: tool.slug });
    }),
  };
  return client;
});
