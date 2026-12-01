import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { HttpClient, HttpClientError } from "effect/http";

import * as ComposioClient from "./ComposioClient.ts";
import { fakeComposio, type FakeAnswer, type RecordedRequest } from "./testHttp.ts";

const FAKE_KEY = "ak_fake_for_tests_only_0000";

const withClient = <A, E>(
  answer: (request: RecordedRequest) => FakeAnswer,
  body: (
    client: ComposioClient.ComposioClient,
    requests: ReadonlyArray<RecordedRequest>,
  ) => Effect.Effect<A, E>,
) => {
  const fake = fakeComposio(answer);
  return ComposioClient.make({ apiKey: Redacted.make(FAKE_KEY) }).pipe(
    Effect.flatMap((client) => body(client, fake.requests)),
    Effect.provideService(HttpClient.HttpClient, fake.client),
  );
};

const page = (items: ReadonlyArray<unknown>, next?: string) => ({
  items,
  next_cursor: next ?? null,
  total_items: items.length,
});

const toolkit = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  name: slug.toUpperCase(),
  auth_schemes: ["OAUTH2"],
  composio_managed_auth_schemes: ["OAUTH2"],
  no_auth: false,
  meta: { description: `${slug} app`, logo: null, categories: [], tools_count: 3 },
  ...extra,
});

const tool = (slug: string, toolkitSlug: string, tags: ReadonlyArray<string> = []) => ({
  slug,
  name: slug,
  description: `does ${slug}`,
  toolkit: { slug: toolkitSlug, name: toolkitSlug },
  input_parameters: { type: "object", properties: {} },
  tags,
});

describe("ComposioClient", () => {
  it.effect("validates with GET /toolkits?limit=1 and the key in x-api-key", () =>
    withClient(
      () => ({ body: page([toolkit("github")]) }),
      (client, requests) =>
        Effect.gen(function* () {
          yield* client.validateKey;
          assert.strictEqual(requests.length, 1);
          const [request] = requests;
          assert.strictEqual(request?.method, "GET");
          assert.strictEqual(request?.path, "/api/v3.1/toolkits");
          assert.strictEqual(request?.query.get("limit"), "1");
          assert.strictEqual(request?.headers["x-api-key"], FAKE_KEY);
        }),
    ),
  );

  it.effect("turns a 401 into ComposioInvalidKeyError without the key in it", () =>
    withClient(
      () => ({
        status: 401,
        body: {
          error: {
            message: `Invalid API key: ${FAKE_KEY}`,
            code: 801,
            slug: "APIKey_InvalidAPIKey",
            status: 401,
          },
        },
      }),
      (client) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(client.validateKey);
          assert.strictEqual(error._tag, "ComposioInvalidKeyError");
          assert.notInclude(JSON.stringify(error), FAKE_KEY);
          assert.notInclude(error.message, FAKE_KEY);
        }),
    ),
  );

  it.effect("reports rate limits with Retry-After", () =>
    withClient(
      () => ({ status: 429, headers: { "retry-after": "12" }, body: { message: "slow down" } }),
      (client) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(client.validateKey);
          assert.strictEqual(error._tag, "ComposioRateLimitedError");
          if (error._tag === "ComposioRateLimitedError") {
            assert.strictEqual(error.retryAfterSeconds, 12);
          }
        }),
    ),
  );

  it.effect("scrubs the key from any other refusal", () =>
    withClient(
      () => ({ status: 500, body: { error: { message: `boom ${FAKE_KEY}`, slug: "Internal" } } }),
      (client) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(client.validateKey);
          assert.strictEqual(error._tag, "ComposioRequestError");
          assert.notInclude(error.message, FAKE_KEY);
          assert.include(error.message, "boom ****");
        }),
    ),
  );

  it.effect("reads every toolkit page, drops deprecated ones, and caches the result", () =>
    withClient(
      (request) =>
        request.query.get("cursor") === "page2"
          ? { body: page([toolkit("slack"), toolkit("old", { deprecated: true })]) }
          : { body: page([toolkit("github")], "page2") },
      (client, requests) =>
        Effect.gen(function* () {
          const first = yield* client.listToolkits;
          assert.deepEqual(
            first.map((item) => item.slug),
            ["github", "slack"],
          );
          assert.strictEqual(first[0]?.connectMode, "oauth");
          assert.strictEqual(requests.length, 2);
          assert.strictEqual(requests[0]?.query.get("limit"), "1000");

          yield* client.listToolkits;
          assert.strictEqual(requests.length, 2, "second read comes from the cache");

          yield* client.refreshToolkits;
          assert.strictEqual(requests.length, 4, "refresh goes back to Composio");
        }),
    ),
  );

  it.effect("stops paging when a cursor repeats", () =>
    withClient(
      () => ({ body: page([toolkit("loop")], "same") }),
      (client, requests) =>
        Effect.gen(function* () {
          yield* client.listToolkits;
          assert.strictEqual(requests.length, 2);
        }),
    ),
  );

  it.effect("lists one user's connected accounts", () =>
    withClient(
      () => ({
        body: page([
          {
            id: "ca_1",
            status: "ACTIVE",
            toolkit: { slug: "github" },
            auth_config: { id: "ac_1", is_composio_managed: true, is_disabled: false },
            created_at: "2026-12-01T00:00:00Z",
          },
          { id: "ca_2", status: "SOMETHING_NEW", toolkit: { slug: "slack" } },
        ]),
      }),
      (client, requests) =>
        Effect.gen(function* () {
          const accounts = yield* client.listConnectedAccounts({
            userId: "peeps",
            toolkitSlugs: ["github", "slack"],
          });
          assert.deepEqual(requests[0]?.query.getAll("user_ids"), ["peeps"]);
          assert.deepEqual(requests[0]?.query.getAll("toolkit_slugs"), ["github", "slack"]);
          assert.strictEqual(accounts[0]?.status, "ACTIVE");
          assert.strictEqual(accounts[1]?.status, "SOMETHING_NEW");
          assert.isFalse(accounts[0]?.disabled);
        }),
    ),
  );

  it.effect("starts a connect link through a fresh tool-router session", () => {
    let sessions = 0;
    return withClient(
      (request) => {
        if (request.path.endsWith("/tool_router/session")) {
          sessions += 1;
          return { status: 201, body: { session_id: `trs_${sessions}`, mcp: { url: "x" } } };
        }
        return {
          status: 201,
          body: {
            link_token: "lt",
            redirect_url: "https://connect.composio.dev/link/lt",
            connected_account_id: "ca_9",
            expires_at: "2026-12-01T00:10:00Z",
          },
        };
      },
      (client, requests) =>
        Effect.gen(function* () {
          const link = yield* client.startConnectLink({ userId: "peeps", toolkitSlug: "gmail" });
          yield* client.startConnectLink({
            userId: "peeps",
            toolkitSlug: "slack",
            callbackUrl: "http://localhost:3773/done",
          });
          assert.deepEqual(link, {
            redirectUrl: "https://connect.composio.dev/link/lt",
            connectedAccountId: "ca_9",
            expiresAt: "2026-12-01T00:10:00Z",
          });
          assert.deepEqual(
            requests.map((request) => `${request.method} ${request.path.replace("/api/v3.1", "")}`),
            [
              "POST /tool_router/session",
              "POST /tool_router/session/trs_1/link",
              "POST /tool_router/session",
              "POST /tool_router/session/trs_2/link",
            ],
          );
          assert.deepEqual(requests[0]?.body, { user_id: "peeps" });
          assert.deepEqual(requests[1]?.body, { toolkit: "gmail" });
          assert.deepEqual(requests[3]?.body, {
            toolkit: "slack",
            callback_url: "http://localhost:3773/done",
          });
        }),
    );
  });

  it.effect("disconnects, revoking the token only when asked", () =>
    withClient(
      () => ({ body: { success: true } }),
      (client, requests) =>
        Effect.gen(function* () {
          yield* client.deleteConnectedAccount("ca_1");
          yield* client.deleteConnectedAccount("ca_2", { revoke: true });
          assert.strictEqual(requests[0]?.method, "DELETE");
          assert.strictEqual(requests[0]?.path, "/api/v3.1/connected_accounts/ca_1");
          assert.isNull(requests[0]?.query.get("revoke_on_delete") ?? null);
          assert.strictEqual(requests[1]?.query.get("revoke_on_delete"), "true");
        }),
    ),
  );

  it.effect("reports a transport failure as unreachable, without the key", () =>
    ComposioClient.make({ apiKey: Redacted.make(FAKE_KEY) }).pipe(
      Effect.flatMap((client) => Effect.flip(client.validateKey)),
      Effect.map((error) => {
        assert.strictEqual(error._tag, "ComposioUnreachableError");
        assert.notInclude(error.message, FAKE_KEY);
        assert.notInclude(JSON.stringify(error), FAKE_KEY);
      }),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, description: "offline" }),
            }),
          ),
        ),
      ),
    ),
  );

  it.effect("lists allowlisted tools: whole apps, single tools, minus denied", () =>
    withClient(
      (request) =>
        request.query.get("tool_slugs") !== null
          ? { body: page([tool("SLACK_SEND_MESSAGE", "slack", ["createHint"])]) }
          : {
              body: page([
                tool("GITHUB_LIST_ISSUES", "github", ["readOnlyHint"]),
                tool("GITHUB_DELETE_REPO", "github", ["destructiveHint"]),
              ]),
            },
      (client, requests) =>
        Effect.gen(function* () {
          const tools = yield* client.toolsForAllowlist({
            apps: ["github"],
            allow: ["slack_send_message"],
            deny: ["GITHUB_DELETE_REPO"],
          });
          assert.deepEqual(
            tools.map((item) => [item.slug, item.access]),
            [
              ["GITHUB_LIST_ISSUES", "read"],
              ["SLACK_SEND_MESSAGE", "write"],
            ],
          );
          const byApps = requests.find((request) => request.query.get("toolkit_slug") !== null);
          const bySlug = requests.find((request) => request.query.get("tool_slugs") !== null);
          assert.strictEqual(byApps?.query.get("toolkit_slug"), "github");
          assert.strictEqual(bySlug?.query.get("tool_slugs"), "SLACK_SEND_MESSAGE");
        }),
    ),
  );

  it.effect("asks Composio nothing for an empty allowlist", () =>
    withClient(
      () => ({ body: page([]) }),
      (client, requests) =>
        Effect.gen(function* () {
          assert.deepEqual(yield* client.toolsForAllowlist({ apps: [], allow: [], deny: [] }), []);
          assert.strictEqual(requests.length, 0);
        }),
    ),
  );

  it.effect("refuses a tool outside the allowlist without running it", () =>
    withClient(
      (request) =>
        request.path.startsWith("/api/v3.1/tools/execute/")
          ? { body: { successful: true, data: {}, error: null } }
          : { body: page([tool("GMAIL_SEND_EMAIL", "gmail", ["createHint"])]) },
      (client, requests) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(
            client.executeAllowedTool(
              { apps: ["github"], allow: [], deny: [] },
              { userId: "peeps", toolSlug: "GMAIL_SEND_EMAIL", arguments: {} },
            ),
          );
          assert.strictEqual(error._tag, "ComposioToolNotAllowedError");
          assert.isFalse(requests.some((request) => request.path.includes("/execute/")));
        }),
    ),
  );

  it.effect("refuses a denied tool on a ticked app", () =>
    withClient(
      (request) =>
        request.path.startsWith("/api/v3.1/tools/execute/")
          ? { body: { successful: true, data: {}, error: null } }
          : { body: page([tool("GITHUB_DELETE_A_REPOSITORY", "github", ["destructiveHint"])]) },
      (client, requests) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(
            client.executeAllowedTool(
              { apps: ["github"], allow: [], deny: ["GITHUB_DELETE_A_REPOSITORY"] },
              { userId: "peeps", toolSlug: "GITHUB_DELETE_A_REPOSITORY", arguments: {} },
            ),
          );
          assert.strictEqual(error._tag, "ComposioToolNotAllowedError");
          assert.isFalse(requests.some((request) => request.path.includes("/execute/")));
        }),
    ),
  );

  it.effect("runs an allowed tool with the user id and arguments", () =>
    withClient(
      (request) =>
        request.path.startsWith("/api/v3.1/tools/execute/")
          ? { body: { successful: true, data: { id: 7 }, error: null, log_id: "log_1" } }
          : { body: page([tool("GITHUB_CREATE_ISSUE", "github", ["createHint"])]) },
      (client, requests) =>
        Effect.gen(function* () {
          const result = yield* client.executeAllowedTool(
            { apps: ["github"], allow: [], deny: [] },
            { userId: "peeps", toolSlug: "github_create_issue", arguments: { title: "hi" } },
          );
          assert.deepEqual(result, {
            successful: true,
            data: { id: 7 },
            error: null,
            logId: "log_1",
          });
          const run = requests.find((request) => request.path.includes("/execute/"));
          assert.strictEqual(run?.path, "/api/v3.1/tools/execute/GITHUB_CREATE_ISSUE");
          assert.deepEqual(run?.body, { user_id: "peeps", arguments: { title: "hi" } });
        }),
    ),
  );
});

describe("keyFingerprint", () => {
  it("differs per key and never contains the key", () => {
    const one = ComposioClient.keyFingerprint(Redacted.make(FAKE_KEY));
    const two = ComposioClient.keyFingerprint(Redacted.make(`${FAKE_KEY}x`));
    assert.notStrictEqual(one, two);
    assert.strictEqual(one.length, 16);
    assert.notInclude(FAKE_KEY, one);
  });
});
