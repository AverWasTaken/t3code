/** Response shapes of Composio's v3.1 REST API, reduced to the fields Peeps reads. */
import * as Schema from "effect/Schema";

const OptionalString = Schema.optional(Schema.NullOr(Schema.String));
const OptionalNumber = Schema.optional(Schema.NullOr(Schema.Number));
const OptionalBoolean = Schema.optional(Schema.NullOr(Schema.Boolean));
const OptionalStrings = Schema.optional(Schema.NullOr(Schema.Array(Schema.String)));

export const Page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({
    items: Schema.Array(item),
    next_cursor: OptionalString,
    total_items: OptionalNumber,
  });

export const CategoryJson = Schema.Struct({ id: Schema.String, name: Schema.String });

export const ToolkitJson = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  auth_schemes: OptionalStrings,
  composio_managed_auth_schemes: OptionalStrings,
  no_auth: OptionalBoolean,
  deprecated: Schema.optional(Schema.Unknown),
  meta: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        description: OptionalString,
        logo: OptionalString,
        app_url: OptionalString,
        categories: Schema.optional(Schema.NullOr(Schema.Array(CategoryJson))),
        tools_count: OptionalNumber,
      }),
    ),
  ),
});
export type ToolkitJson = typeof ToolkitJson.Type;

export const ConnectedAccountJson = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  status_reason: OptionalString,
  toolkit: Schema.Struct({ slug: Schema.String }),
  auth_config: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        id: OptionalString,
        is_composio_managed: OptionalBoolean,
        is_disabled: OptionalBoolean,
      }),
    ),
  ),
  alias: OptionalString,
  is_disabled: OptionalBoolean,
  created_at: OptionalString,
  updated_at: OptionalString,
});
export type ConnectedAccountJson = typeof ConnectedAccountJson.Type;

export const SessionJson = Schema.Struct({ session_id: Schema.String });

export const LinkJson = Schema.Struct({
  redirect_url: Schema.String,
  connected_account_id: OptionalString,
  link_token: OptionalString,
  expires_at: OptionalString,
});

export const ToolJson = Schema.Struct({
  slug: Schema.String,
  name: OptionalString,
  description: OptionalString,
  toolkit: Schema.Struct({ slug: Schema.String, name: OptionalString }),
  input_parameters: Schema.optional(Schema.Unknown),
  tags: OptionalStrings,
  no_auth: OptionalBoolean,
  version: OptionalString,
  is_deprecated: OptionalBoolean,
});
export type ToolJson = typeof ToolJson.Type;

export const ExecuteJson = Schema.Struct({
  data: Schema.optional(Schema.Unknown),
  error: OptionalString,
  successful: Schema.Boolean,
  log_id: OptionalString,
});

export const DeleteJson = Schema.Struct({ success: Schema.optional(Schema.Boolean) });

export const ErrorBodyJson = Schema.Struct({
  error: Schema.Struct({
    message: OptionalString,
    slug: OptionalString,
    code: Schema.optional(Schema.NullOr(Schema.Union([Schema.Number, Schema.String]))),
  }),
});

/** What Peeps' UI and server use: plain camelCase, no nulls. */
export interface ToolkitCategory {
  readonly id: string;
  readonly name: string;
}

/**
 * `oauth`: sign in through Composio's own OAuth app. `credentials`: type an API key or similar
 * into Composio's hosted page. `own-oauth-app`: OAuth with no Composio-managed app.
 */
export type ToolkitConnectMode = "none" | "oauth" | "credentials" | "own-oauth-app";

export interface Toolkit {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly logo: string | null;
  readonly categories: ReadonlyArray<ToolkitCategory>;
  readonly toolsCount: number | null;
  readonly authSchemes: ReadonlyArray<string>;
  readonly managedAuthSchemes: ReadonlyArray<string>;
  readonly connectMode: ToolkitConnectMode;
}

export type ConnectedAccountStatus =
  | "INITIALIZING"
  | "INITIATED"
  | "ACTIVE"
  | "FAILED"
  | "EXPIRED"
  | "INACTIVE"
  | "REVOKED";

export interface ConnectedAccount {
  readonly id: string;
  readonly toolkitSlug: string;
  /** Composio's status, kept as a string so a new value does not break decoding. */
  readonly status: ConnectedAccountStatus | (string & {});
  readonly statusReason: string | null;
  readonly alias: string | null;
  readonly disabled: boolean;
  readonly createdAt: string | null;
}

export interface ConnectLink {
  readonly redirectUrl: string;
  readonly connectedAccountId: string | null;
  readonly expiresAt: string | null;
}

export type ToolAccessKind = "read" | "write" | "destructive" | "unknown";

export interface Tool {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly toolkitSlug: string;
  readonly inputSchema: unknown;
  readonly tags: ReadonlyArray<string>;
  readonly noAuth: boolean;
  readonly access: ToolAccessKind;
}

export interface ToolExecution {
  readonly successful: boolean;
  readonly data: unknown;
  readonly error: string | null;
  readonly logId: string | null;
}
