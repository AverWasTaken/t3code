/**
 * Keeps the user's Composio API key in `<directory>/.env` on the server it belongs to. The file
 * is owner-only (0600, directory 0700), written atomically, and the key only ever leaves this
 * module as `Redacted` or masked.
 */
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import * as HostProcess from "@t3tools/shared/HostProcess";

import { parseEnvFile, updateEnvFile } from "./envFile.ts";
import {
  ComposioKeyFormatError,
  ComposioKeyStoreError,
  ComposioUserIdFormatError,
} from "./errors.ts";

export const ENV_FILE_NAME = ".env";
export const API_KEY_VAR = "COMPOSIO_API_KEY";
export const USER_ID_VAR = "COMPOSIO_USER_ID";
/** Same id on every server by default, so one Composio project shares its connections. */
export const DEFAULT_USER_ID = "peeps";

const ENV_FILE_HEADER = [
  "Peeps settings for this server. Owner-only; never commit or share this file.",
  "Written by Peeps. Lines you add yourself are kept.",
].join("\n");

const KEY_CHARACTERS = /^[A-Za-z0-9_\-.]+$/;
const USER_ID = /^[A-Za-z0-9_.:@-]{1,128}$/;

/** Trims what a person pasted and rejects things that cannot be a project API key. */
export const normalizeApiKey = (raw: string): Effect.Effect<string, ComposioKeyFormatError> => {
  const key = raw.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (key.length === 0) return Effect.fail(new ComposioKeyFormatError({ reason: "empty" }));
  if (key.startsWith("uak_")) {
    return Effect.fail(new ComposioKeyFormatError({ reason: "user-key" }));
  }
  if (!KEY_CHARACTERS.test(key)) {
    return Effect.fail(new ComposioKeyFormatError({ reason: "invalid-characters" }));
  }
  if (key.length < 10 || key.length > 256) {
    return Effect.fail(new ComposioKeyFormatError({ reason: "length" }));
  }
  return Effect.succeed(key);
};

/** `ak_****wxyz`: the prefix up to its first underscore and the last four characters. */
export const maskApiKey = (key: string): string => {
  if (key.length < 12) return "****";
  const underscore = key.indexOf("_");
  const prefix = underscore > 0 && underscore <= 4 ? key.slice(0, underscore + 1) : "";
  return `${prefix}****${key.slice(-4)}`;
};

export interface ComposioKeyStatus {
  readonly configured: boolean;
  /** Safe to show; null when no key is saved. */
  readonly masked: string | null;
  readonly userId: string;
  readonly path: string;
}

export interface ComposioKeyStore {
  readonly path: string;
  readonly status: Effect.Effect<ComposioKeyStatus, ComposioKeyStoreError>;
  readonly getApiKey: Effect.Effect<
    Option.Option<Redacted.Redacted<string>>,
    ComposioKeyStoreError
  >;
  readonly getUserId: Effect.Effect<string, ComposioKeyStoreError>;
  /** Saves an already validated key. Check it with `ComposioClient.validateKey` first. */
  readonly setApiKey: (
    key: Redacted.Redacted<string>,
  ) => Effect.Effect<ComposioKeyStatus, ComposioKeyStoreError | ComposioKeyFormatError>;
  readonly removeApiKey: Effect.Effect<ComposioKeyStatus, ComposioKeyStoreError>;
  /** Power-user override of the Composio `user_id` this server acts as. */
  readonly setUserId: (
    userId: string,
  ) => Effect.Effect<ComposioKeyStatus, ComposioKeyStoreError | ComposioUserIdFormatError>;
}

export interface ComposioKeyStoreOptions {
  /** Peeps' own data directory on this server, e.g. `<T3 state dir>/t3bot`. */
  readonly directory: string;
}

export const make = Effect.fn("ComposioKeyStore.make")(function* (
  options: ComposioKeyStoreOptions,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const filePath = path.join(options.directory, ENV_FILE_NAME);
  const writes = yield* Semaphore.make(1);

  const storeError = (operation: string) => (cause: unknown) =>
    new ComposioKeyStoreError({ operation, path: filePath, cause });

  // An editor or a copy can widen the mode; tighten it again before trusting the file.
  const tightenIfLoose = fileSystem
    .stat(filePath)
    .pipe(
      Effect.flatMap((info) =>
        platform !== "win32" && (info.mode & 0o077) !== 0
          ? fileSystem.chmod(filePath, 0o600)
          : Effect.void,
      ),
    );

  const readText = fileSystem.readFileString(filePath).pipe(
    Effect.tap(() => tightenIfLoose),
    Effect.catchIf(
      (cause) => cause.reason._tag === "NotFound",
      () => Effect.succeed(""),
    ),
    Effect.mapError(storeError("read")),
  );

  const readValues = readText.pipe(Effect.map(parseEnvFile));

  const statusOf = (values: ReadonlyMap<string, string>): ComposioKeyStatus => {
    const key = values.get(API_KEY_VAR);
    const configured = key !== undefined && key.length > 0;
    return {
      configured,
      masked: configured ? maskApiKey(key) : null,
      userId: values.get(USER_ID_VAR) || DEFAULT_USER_ID,
      path: filePath,
    };
  };

  const writeText = Effect.fn("ComposioKeyStore.writeText")(
    function* (text: string) {
      yield* fileSystem.makeDirectory(options.directory, { recursive: true });
      if (platform !== "win32") yield* fileSystem.chmod(options.directory, 0o700);
      const tempPath = `${filePath}.${SecureRandom.uuidV4Unsafe()}.tmp`;
      // Created 0600 from the first byte, so the key is never readable by others mid-write.
      yield* fileSystem.writeFileString(tempPath, text, { flag: "wx", mode: 0o600 }).pipe(
        Effect.flatMap(() => fileSystem.rename(tempPath, filePath)),
        Effect.onError(() => fileSystem.remove(tempPath).pipe(Effect.ignore)),
      );
      if (platform !== "win32") yield* fileSystem.chmod(filePath, 0o600);
    },
    Effect.mapError(storeError("write")),
  );

  const update = (updates: Readonly<Record<string, string | undefined>>) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const next = updateEnvFile(yield* readText, updates, ENV_FILE_HEADER);
        yield* writeText(next);
        return statusOf(parseEnvFile(next));
      }),
    );

  const store: ComposioKeyStore = {
    path: filePath,
    status: readValues.pipe(Effect.map(statusOf)),
    getApiKey: readValues.pipe(
      Effect.map((values) => {
        const key = values.get(API_KEY_VAR);
        return key === undefined || key.length === 0
          ? Option.none()
          : Option.some(Redacted.make(key, { label: API_KEY_VAR }));
      }),
    ),
    getUserId: readValues.pipe(Effect.map((values) => statusOf(values).userId)),
    setApiKey: (key) =>
      normalizeApiKey(Redacted.value(key)).pipe(
        Effect.flatMap((normalized) => update({ [API_KEY_VAR]: normalized })),
      ),
    removeApiKey: update({ [API_KEY_VAR]: undefined }),
    setUserId: (userId) =>
      USER_ID.test(userId)
        ? update({ [USER_ID_VAR]: userId === DEFAULT_USER_ID ? undefined : userId })
        : Effect.fail(new ComposioUserIdFormatError()),
  };
  return store;
});
