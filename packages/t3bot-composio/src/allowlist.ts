/**
 * A bot's outside-app allowlist and the rules the Peeps MCP proxy applies with it. It is kept in
 * Peeps' policy storage, outside the bot's own folder, so a bot cannot widen it. Nothing is
 * allowed unless listed.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ConnectedAccount, Tool, ToolAccessKind } from "./schemas.ts";

const Slugs = Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([])));

export const ComposioAllowlist = Schema.Struct({
  /** Toolkit slugs whose every tool is allowed (the simple "tick an app" switch). */
  apps: Slugs,
  /** Single tool slugs allowed even when their app is not ticked. */
  allow: Slugs,
  /** Tool slugs never allowed; beats `apps` and `allow`. */
  deny: Slugs,
});
export type ComposioAllowlist = typeof ComposioAllowlist.Type;

export const EMPTY_ALLOWLIST: ComposioAllowlist = { apps: [], allow: [], deny: [] };

/** Decodes the `composio` value of a bot's policy file; missing lists mean nothing is allowed. */
export const decodeComposioAllowlist = Schema.decodeUnknownEffect(ComposioAllowlist);

const lower = (values: ReadonlyArray<string>) =>
  new Set(values.map((value) => value.toLowerCase()));

export interface AllowlistMatcher {
  readonly isAllowed: (tool: { readonly slug: string; readonly toolkitSlug: string }) => boolean;
  /** Toolkits a tool listing must ask Composio about. */
  readonly apps: ReadonlyArray<string>;
  readonly singleTools: ReadonlyArray<string>;
  readonly isEmpty: boolean;
}

export const matchAllowlist = (allowlist: ComposioAllowlist): AllowlistMatcher => {
  const apps = lower(allowlist.apps);
  const allow = lower(allowlist.allow);
  const deny = lower(allowlist.deny);
  return {
    isAllowed: ({ slug, toolkitSlug }) => {
      const tool = slug.toLowerCase();
      if (deny.has(tool)) return false;
      return allow.has(tool) || apps.has(toolkitSlug.toLowerCase());
    },
    apps: [...apps],
    singleTools: [...allow].filter((slug) => !deny.has(slug)).map((slug) => slug.toUpperCase()),
    isEmpty: apps.size === 0 && allow.size === 0,
  };
};

/**
 * Composio's tool hints (`readOnlyHint`, `createHint`, `updateHint`, `destructiveHint`) are
 * best effort and not on every tool, so anything without a clear read-only hint is `unknown`
 * and should be treated like a write when asking for approval.
 */
export const toolAccessKind = (tags: ReadonlyArray<string>): ToolAccessKind => {
  const hints = new Set(tags);
  if (hints.has("destructiveHint")) return "destructive";
  if (hints.has("createHint") || hints.has("updateHint")) return "write";
  if (hints.has("readOnlyHint")) return "read";
  return "unknown";
};

export const needsApprovalByDefault = (access: ToolAccessKind): boolean => access !== "read";

/** Toolkits with an ACTIVE, enabled connection. */
export const connectedToolkits = (accounts: ReadonlyArray<ConnectedAccount>): ReadonlySet<string> =>
  new Set(
    accounts
      .filter((account) => account.status === "ACTIVE" && !account.disabled)
      .map((account) => account.toolkitSlug.toLowerCase()),
  );

/** Tools a bot can actually run: allowed, and either needing no auth or connected. */
export const usableTools = (
  tools: ReadonlyArray<Tool>,
  allowlist: ComposioAllowlist,
  accounts: ReadonlyArray<ConnectedAccount>,
): ReadonlyArray<Tool> => {
  const matcher = matchAllowlist(allowlist);
  const connected = connectedToolkits(accounts);
  return tools.filter(
    (tool) =>
      matcher.isAllowed(tool) && (tool.noAuth || connected.has(tool.toolkitSlug.toLowerCase())),
  );
};

/**
 * Agents lose tools when a session declares too many (Antigravity dropped some near 300), so
 * past this many a bot gets three search/describe/run tools instead of one tool per action.
 */
export const DEFAULT_DIRECT_TOOL_LIMIT = 40;

export type ToolExposure = "direct" | "search";

export const chooseToolExposure = (
  usableToolCount: number,
  directLimit: number = DEFAULT_DIRECT_TOOL_LIMIT,
): ToolExposure => (usableToolCount <= directLimit ? "direct" : "search");
