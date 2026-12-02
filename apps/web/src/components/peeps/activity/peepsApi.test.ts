import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClientRequest, HttpClientResponse } from "effect/http";

import { ActivityAnswer, readAnswer } from "./peepsApi";

const decode = Schema.decodeUnknownEffect(ActivityAnswer);
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const answerTo = (status: number, body: unknown, type = "application/json") =>
  readAnswer(
    decode,
    HttpClientResponse.fromWeb(
      HttpClientRequest.get("https://machine/api/peeps/bots/p/activity"),
      new Response(typeof body === "string" ? body : toJson(body), {
        status,
        headers: { "content-type": type },
      }),
    ),
  );

describe("what a machine answers", () => {
  it.effect("is taken when it is ours", () =>
    Effect.gen(function* () {
      const item = {
        id: 1,
        at: "2026-12-02T10:00:00.000Z",
        threadId: null,
        kind: "bot.noticed",
        result: "ok",
      };
      const body = { peeps: 1, state: "ready", counts: true, items: [item], next: null } as const;
      assert.deepEqual(yield* answerTo(200, body), body);
    }),
  );

  it.effect.each([
    ["T3's own page, as production answers", 200, "<!doctype html>", "text/html"],
    ["nothing there, as development answers", 404, "Not Found", "text/plain"],
    ["a headless server", 503, "No static directory configured and no dev URL set.", "text/plain"],
    ["someone else's JSON", 200, { ok: true }, "application/json"],
    ["someone else's 404", 404, { error: "nope" }, "application/json"],
  ] as const)("is an older server for %s", ([, status, body, type]) =>
    Effect.gen(function* () {
      assert.deepEqual(yield* answerTo(status, body, type), { state: "older" });
    }),
  );

  it.effect("says when the folder is no bot there, or the sign-in may not look", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* answerTo(404, { peeps: 1, error: "not_found" }), {
        state: "not-a-bot",
      });
      assert.deepEqual(yield* answerTo(403, { code: "insufficient_scope" }), { state: "denied" });
      assert.deepEqual(yield* answerTo(401, "no"), { state: "denied" });
    }),
  );

  it.effect("fails on a refused sign-in, so that T3 can renew it, and on what it can't read", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        answerTo(401, {
          _tag: "EnvironmentAuthInvalidError",
          code: "auth_invalid",
          reason: "invalid_credential",
          traceId: "trace",
        }),
      );
      assert.equal(refused._tag, "EnvironmentAuthInvalidError");
      yield* Effect.flip(answerTo(200, { peeps: 1, state: "new-state" }));
      yield* Effect.flip(answerTo(500, { error: "boom" }));
      yield* Effect.flip(answerTo(429, "slow down", "text/plain"));
      yield* Effect.flip(answerTo(503, "tunnel is down", "text/plain"));
    }),
  );
});
