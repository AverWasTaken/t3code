import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import {
  connectModeOf,
  groupToolkitsByCategory,
  makeCachedValue,
  searchToolkits,
  toToolkit,
} from "./catalog.ts";
import type { Toolkit } from "./schemas.ts";

const make = (
  slug: string,
  categories: ReadonlyArray<{ id: string; name: string }>,
  description = "",
): Toolkit => ({
  slug,
  name: slug[0]?.toUpperCase() + slug.slice(1),
  description,
  logo: null,
  categories,
  toolsCount: null,
  authSchemes: [],
  managedAuthSchemes: [],
  connectMode: "none",
});

const dev = { id: "dev", name: "Developer tools" };
const chat = { id: "chat", name: "Communication" };

describe("connectModeOf", () => {
  it("tells how a toolkit is connected", () => {
    const mode = (noAuth: boolean, authSchemes: string[], managedAuthSchemes: string[]) =>
      connectModeOf({ noAuth, authSchemes, managedAuthSchemes });
    assert.strictEqual(mode(true, ["OAUTH2"], []), "none");
    assert.strictEqual(mode(false, [], []), "none");
    assert.strictEqual(mode(false, ["OAUTH2"], ["OAUTH2"]), "oauth");
    assert.strictEqual(mode(false, ["API_KEY"], []), "credentials");
    assert.strictEqual(mode(false, ["OAUTH2", "BEARER_TOKEN"], []), "credentials");
    assert.strictEqual(mode(false, ["OAUTH2"], []), "own-oauth-app");
  });

  it("maps Composio's toolkit JSON with missing fields", () => {
    const toolkit = toToolkit({ slug: "x", name: "X", meta: null });
    assert.deepEqual(toolkit.categories, []);
    assert.strictEqual(toolkit.description, "");
    assert.strictEqual(toolkit.connectMode, "none");
  });
});

describe("groupToolkitsByCategory", () => {
  it("puts a toolkit in each category, sorts by name, and keeps Other last", () => {
    const groups = groupToolkitsByCategory([
      make("slack", [chat]),
      make("github", [dev, chat]),
      make("zeta", []),
      make("bitbucket", [dev]),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.category.name, group.toolkits.map((item) => item.slug)]),
      [
        ["Communication", ["github", "slack"]],
        ["Developer tools", ["bitbucket", "github"]],
        ["Other", ["zeta"]],
      ],
    );
  });
});

describe("searchToolkits", () => {
  it("matches every word against name, slug, description, and categories", () => {
    const toolkits = [make("github", [dev], "code hosting"), make("slack", [chat], "team chat")];
    assert.deepEqual(
      searchToolkits(toolkits, "developer code").map((item) => item.slug),
      ["github"],
    );
    assert.deepEqual(
      searchToolkits(toolkits, "  ").map((item) => item.slug),
      ["github", "slack"],
    );
    assert.deepEqual(searchToolkits(toolkits, "nothing"), []);
  });
});

describe("makeCachedValue", () => {
  it.effect("serves the cached value until the TTL or the key changes", () =>
    Effect.gen(function* () {
      const loads = yield* Ref.make(0);
      const load = Ref.updateAndGet(loads, (count) => count + 1);
      const cache = yield* makeCachedValue<number, never>("1 hour");

      assert.strictEqual(yield* cache.get("key-a", load), 1);
      assert.strictEqual(yield* cache.get("key-a", load), 1);
      assert.strictEqual(yield* cache.get("key-b", load), 2, "another key reloads");

      yield* TestClock.adjust("2 hours");
      assert.strictEqual(yield* cache.get("key-b", load), 3, "stale after the TTL");

      yield* cache.invalidate;
      assert.strictEqual(yield* cache.get("key-b", load), 4);
    }),
  );

  it.effect("does not cache failures", () =>
    Effect.gen(function* () {
      const cache = yield* makeCachedValue<number, string>();
      const failed = yield* Effect.flip(cache.get("key", Effect.fail("down")));
      assert.strictEqual(failed, "down");
      assert.strictEqual(yield* cache.get("key", Effect.succeed(5)), 5);
    }),
  );
});
