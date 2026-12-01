import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const FAKE_KEY = "ak_test_0123456789abcdefWXYZ";

const withStore = <A, E>(
  body: (
    store: ComposioKeyStore.ComposioKeyStore,
    context: { readonly directory: string; readonly unix: boolean },
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "composio-key-store-" });
    const directory = path.join(root, "t3bot");
    const store = yield* ComposioKeyStore.make({ directory });
    const unix = (yield* HostProcess.Platform) !== "win32";
    return yield* body(store, { directory, unix });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("normalizeApiKey", () => {
  it.effect("trims and unquotes a pasted key", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* ComposioKeyStore.normalizeApiKey(`  "${FAKE_KEY}"\n`), FAKE_KEY);
    }),
  );

  it.effect("rejects empty, user keys, spaces, and odd lengths", () =>
    Effect.gen(function* () {
      for (const [input, reason] of [
        ["   ", "empty"],
        ["uak_0123456789abcdef", "user-key"],
        ["ak_abc def0123456", "invalid-characters"],
        ["ak_x\nEVIL=1", "invalid-characters"],
        ["ak_short", "length"],
      ] as const) {
        const exit = yield* Effect.exit(ComposioKeyStore.normalizeApiKey(input));
        assert.isTrue(Exit.isFailure(exit), input);
        const error = yield* Effect.flip(ComposioKeyStore.normalizeApiKey(input));
        assert.strictEqual(error.reason, reason, input);
      }
    }),
  );
});

describe("maskApiKey", () => {
  it("shows only the prefix and the last four characters", () => {
    assert.strictEqual(ComposioKeyStore.maskApiKey(FAKE_KEY), "ak_****WXYZ");
    assert.strictEqual(ComposioKeyStore.maskApiKey("0123456789abcdef"), "****cdef");
    assert.strictEqual(ComposioKeyStore.maskApiKey("short"), "****");
  });
});

describe("ComposioKeyStore", () => {
  it.effect("starts unconfigured with the default user id", () =>
    withStore((store) =>
      Effect.gen(function* () {
        const status = yield* store.status;
        assert.isFalse(status.configured);
        assert.isNull(status.masked);
        assert.strictEqual(status.userId, ComposioKeyStore.DEFAULT_USER_ID);
        assert.isTrue(Option.isNone(yield* store.getApiKey));
      }),
    ),
  );

  it.effect("saves the key owner-only and hands it back only redacted or masked", () =>
    withStore((store, { directory, unix }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const status = yield* store.setApiKey(Redacted.make(` ${FAKE_KEY} `));
        assert.isTrue(status.configured);
        assert.strictEqual(status.masked, "ak_****WXYZ");
        assert.notInclude(JSON.stringify(status), FAKE_KEY);

        const text = yield* fs.readFileString(store.path);
        assert.include(text, `COMPOSIO_API_KEY=${FAKE_KEY}\n`);
        assert.isTrue(text.startsWith("# "));
        if (unix) {
          assert.strictEqual((yield* fs.stat(store.path)).mode & 0o777, 0o600);
          assert.strictEqual((yield* fs.stat(directory)).mode & 0o777, 0o700);
        }
        assert.deepEqual(
          (yield* fs.readDirectory(directory)).filter((name) => name.endsWith(".tmp")),
          [],
        );

        const key = Option.getOrThrow(yield* store.getApiKey);
        assert.strictEqual(Redacted.value(key), FAKE_KEY);
        assert.notInclude(String(key), FAKE_KEY);
        assert.notInclude(JSON.stringify(key), FAKE_KEY);
      }),
    ),
  );

  it.effect("replaces and removes the key but keeps lines a person added", () =>
    withStore((store) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* store.setApiKey(Redacted.make(FAKE_KEY));
        yield* fs.writeFileString(
          store.path,
          `${yield* fs.readFileString(store.path)}MY_OWN=thing\n`,
        );
        yield* store.setApiKey(Redacted.make("ak_second_key_000000ABCD"));
        let text = yield* fs.readFileString(store.path);
        assert.notInclude(text, FAKE_KEY);
        assert.include(text, "COMPOSIO_API_KEY=ak_second_key_000000ABCD\n");
        assert.include(text, "MY_OWN=thing\n");

        const removed = yield* store.removeApiKey;
        assert.isFalse(removed.configured);
        text = yield* fs.readFileString(store.path);
        assert.notInclude(text, "COMPOSIO_API_KEY");
        assert.include(text, "MY_OWN=thing\n");
      }),
    ),
  );

  it.effect("leaves the file alone when the key is malformed", () =>
    withStore((store) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* store.setApiKey(Redacted.make(FAKE_KEY));
        const before = yield* fs.readFileString(store.path);
        const error = yield* Effect.flip(store.setApiKey(Redacted.make("ak_x\nEVIL=1")));
        assert.strictEqual(error._tag, "ComposioKeyFormatError");
        assert.strictEqual(yield* fs.readFileString(store.path), before);
      }),
    ),
  );

  it.effect("tightens a file someone made readable by others", () =>
    withStore((store, { unix }) =>
      Effect.gen(function* () {
        if (!unix) return;
        const fs = yield* FileSystem.FileSystem;
        yield* store.setApiKey(Redacted.make(FAKE_KEY));
        yield* fs.chmod(store.path, 0o644);
        yield* store.status;
        assert.strictEqual((yield* fs.stat(store.path)).mode & 0o777, 0o600);
      }),
    ),
  );

  it.effect("stores a custom user id and validates it", () =>
    withStore((store) =>
      Effect.gen(function* () {
        assert.strictEqual((yield* store.setUserId("jacob@desk")).userId, "jacob@desk");
        assert.strictEqual(yield* store.getUserId, "jacob@desk");
        const error = yield* Effect.flip(store.setUserId("has space"));
        assert.strictEqual(error._tag, "ComposioUserIdFormatError");
        yield* store.setUserId(ComposioKeyStore.DEFAULT_USER_ID);
        const fs = yield* FileSystem.FileSystem;
        assert.notInclude(yield* fs.readFileString(store.path), "COMPOSIO_USER_ID");
      }),
    ),
  );
});
