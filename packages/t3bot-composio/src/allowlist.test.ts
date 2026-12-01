import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  chooseToolExposure,
  decodeComposioAllowlist,
  matchAllowlist,
  toolAccessKind,
  usableTools,
} from "./allowlist.ts";
import type { ConnectedAccount, Tool } from "./schemas.ts";

const tool = (slug: string, toolkitSlug: string, noAuth = false): Tool => ({
  slug,
  name: slug,
  description: "",
  toolkitSlug,
  inputSchema: {},
  tags: [],
  noAuth,
  access: "unknown",
});

const account = (toolkitSlug: string, status: string, disabled = false): ConnectedAccount => ({
  id: `ca_${toolkitSlug}`,
  toolkitSlug,
  status,
  statusReason: null,
  alias: null,
  disabled,
  createdAt: null,
});

describe("decodeComposioAllowlist", () => {
  it.effect("fills missing lists with nothing allowed", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* decodeComposioAllowlist({}), { apps: [], allow: [], deny: [] });
      assert.deepEqual(yield* decodeComposioAllowlist({ apps: ["github"] }), {
        apps: ["github"],
        allow: [],
        deny: [],
      });
      const failed = yield* Effect.flip(decodeComposioAllowlist({ apps: "github" }));
      assert.isDefined(failed);
    }),
  );
});

describe("matchAllowlist", () => {
  it("allows ticked apps and single tools, and deny always wins", () => {
    const matcher = matchAllowlist({
      apps: ["GitHub"],
      allow: ["slack_send_message", "GITHUB_DELETE_REPO"],
      deny: ["github_delete_repo"],
    });
    assert.isTrue(matcher.isAllowed({ slug: "GITHUB_LIST_ISSUES", toolkitSlug: "github" }));
    assert.isTrue(matcher.isAllowed({ slug: "SLACK_SEND_MESSAGE", toolkitSlug: "slack" }));
    assert.isFalse(matcher.isAllowed({ slug: "SLACK_DELETE_CHANNEL", toolkitSlug: "slack" }));
    assert.isFalse(matcher.isAllowed({ slug: "GITHUB_DELETE_REPO", toolkitSlug: "github" }));
    assert.deepEqual(matcher.singleTools, ["SLACK_SEND_MESSAGE"]);
    assert.isTrue(matchAllowlist({ apps: [], allow: [], deny: ["X"] }).isEmpty);
  });
});

describe("toolAccessKind", () => {
  it("reads Composio's hints and treats missing hints as unknown", () => {
    assert.strictEqual(toolAccessKind(["readOnlyHint", "idempotentHint"]), "read");
    assert.strictEqual(toolAccessKind(["createHint"]), "write");
    assert.strictEqual(toolAccessKind(["updateHint", "readOnlyHint"]), "write");
    assert.strictEqual(toolAccessKind(["createHint", "destructiveHint"]), "destructive");
    assert.strictEqual(toolAccessKind(["github", "important"]), "unknown");
  });
});

describe("usableTools", () => {
  it("keeps allowed tools whose app is connected or needs no auth", () => {
    const tools = [
      tool("GITHUB_LIST_ISSUES", "github"),
      tool("SLACK_SEND_MESSAGE", "slack"),
      tool("GMAIL_SEND_EMAIL", "gmail"),
      tool("WEATHER_NOW", "weather", true),
      tool("NOTION_SEARCH", "notion"),
    ];
    const usable = usableTools(
      tools,
      { apps: ["github", "slack", "gmail", "weather"], allow: [], deny: [] },
      [
        account("github", "ACTIVE"),
        account("slack", "INITIATED"),
        account("gmail", "ACTIVE", true),
      ],
    );
    assert.deepEqual(
      usable.map((item) => item.slug),
      ["GITHUB_LIST_ISSUES", "WEATHER_NOW"],
    );
  });
});

describe("chooseToolExposure", () => {
  it("lists tools directly up to the limit and switches to search past it", () => {
    assert.strictEqual(chooseToolExposure(40), "direct");
    assert.strictEqual(chooseToolExposure(41), "search");
    assert.strictEqual(chooseToolExposure(5, 4), "search");
  });
});
