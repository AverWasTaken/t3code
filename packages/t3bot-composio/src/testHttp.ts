import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse, UrlParams } from "effect/http";

const Json = Schema.fromJsonString(Schema.Unknown);
const parseJson = Schema.decodeUnknownSync(Json);
const toJson = Schema.encodeSync(Json);

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export interface FakeAnswer {
  readonly status?: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A fake Composio: `answer` sees each request; every request is recorded in order. */
export const fakeComposio = (answer: (request: RecordedRequest) => FakeAnswer) => {
  const requests: RecordedRequest[] = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const body =
        request.body._tag === "Uint8Array"
          ? parseJson(new TextDecoder().decode(request.body.body))
          : undefined;
      const recorded: RecordedRequest = {
        method: request.method,
        path: url.pathname,
        query: new URLSearchParams(UrlParams.toString(request.urlParams)),
        headers: { ...request.headers },
        body,
      };
      requests.push(recorded);
      const reply = answer(recorded);
      return HttpClientResponse.fromWeb(
        request,
        new Response(reply.body === undefined ? null : toJson(reply.body), {
          status: reply.status ?? 200,
          headers: { "content-type": "application/json", ...reply.headers },
        }),
      );
    }),
  );
  return { client, requests };
};
