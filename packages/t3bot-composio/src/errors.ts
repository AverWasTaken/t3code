import * as Schema from "effect/Schema";

/** Composio refused the key (HTTP 401). */
export class ComposioInvalidKeyError extends Schema.TaggedError<ComposioInvalidKeyError>()(
  "ComposioInvalidKeyError",
  { slug: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return this.slug?.includes("UserApiKey") === true
      ? "This is a Composio user key. Paste a project API key instead."
      : "Composio did not accept this API key.";
  }
}

export class ComposioRateLimitedError extends Schema.TaggedError<ComposioRateLimitedError>()(
  "ComposioRateLimitedError",
  { retryAfterSeconds: Schema.optional(Schema.Number) },
) {
  override get message(): string {
    return this.retryAfterSeconds === undefined
      ? "Composio's rate limit was reached."
      : `Composio's rate limit was reached. Try again in ${this.retryAfterSeconds} seconds.`;
  }
}

/** Any other non-2xx answer. `detail` is Composio's own text with the key scrubbed out. */
export class ComposioRequestError extends Schema.TaggedError<ComposioRequestError>()(
  "ComposioRequestError",
  {
    operation: Schema.String,
    status: Schema.Number,
    slug: Schema.optional(Schema.String),
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    const said = this.detail === undefined ? "" : `: ${this.detail}`;
    return `Composio ${this.operation} failed with HTTP ${this.status}${said}`;
  }
}

export class ComposioUnreachableError extends Schema.TaggedError<ComposioUnreachableError>()(
  "ComposioUnreachableError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Composio could not be reached (${this.operation}).`;
  }
}

export class ComposioResponseError extends Schema.TaggedError<ComposioResponseError>()(
  "ComposioResponseError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Composio returned an unexpected body (${this.operation}).`;
  }
}

export class ComposioToolNotAllowedError extends Schema.TaggedError<ComposioToolNotAllowedError>()(
  "ComposioToolNotAllowedError",
  { toolSlug: Schema.String },
) {
  override get message(): string {
    return `The tool ${this.toolSlug} is not on this bot's allowlist.`;
  }
}

export type ComposioApiError =
  | ComposioInvalidKeyError
  | ComposioRateLimitedError
  | ComposioRequestError
  | ComposioUnreachableError
  | ComposioResponseError;

export class ComposioKeyFormatError extends Schema.TaggedError<ComposioKeyFormatError>()(
  "ComposioKeyFormatError",
  { reason: Schema.Literals(["empty", "user-key", "invalid-characters", "length"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "empty":
        return "Paste a Composio API key.";
      case "user-key":
        return "This is a Composio user key (uak_...). Paste a project API key from Settings > API Keys.";
      case "invalid-characters":
        return "That does not look like a Composio API key: it has spaces or unexpected characters.";
      case "length":
        return "That does not look like a Composio API key: it is too short or too long.";
    }
  }
}

export class ComposioUserIdFormatError extends Schema.TaggedError<ComposioUserIdFormatError>()(
  "ComposioUserIdFormatError",
  {},
) {
  override get message(): string {
    return "A Composio user id is 1 to 128 letters, digits, or . _ : @ -";
  }
}

/** Reading or writing the `.env` file failed. Never carries file contents. */
export class ComposioKeyStoreError extends Schema.TaggedError<ComposioKeyStoreError>()(
  "ComposioKeyStoreError",
  { operation: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} ${this.path}.`;
  }
}
