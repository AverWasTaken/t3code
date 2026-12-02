import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { assert, describe, it } from "@effect/vitest";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopLifecycle from "../app/DesktopLifecycle.ts";
import * as DesktopShutdown from "../app/DesktopShutdown.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";

// Upstream's own rule for the last window, with the Peeps hook in place and no tray started.
const closeLastWindow = Effect.fn(function* (platform: NodeJS.Platform, quitting: boolean) {
  const listeners = new Map<string, () => void>();
  let quits = 0;
  const layer = Layer.mergeAll(
    DesktopState.layer,
    DesktopShutdown.layer,
    Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
      platform,
      isDevelopment: false,
      appImagePath: Option.none(),
    } as DesktopEnvironment.DesktopEnvironment["Service"]),
    Layer.mock(DesktopWindow.DesktopWindow, {}),
    Layer.mock(ElectronWindow.ElectronWindow, {}),
    Layer.mock(ElectronTheme.ElectronTheme, { onUpdated: () => Effect.void }),
    Layer.mock(ElectronApp.ElectronApp, {
      quit: Effect.sync(() => {
        quits += 1;
      }),
      onBeforeQuitForUpdate: () => Effect.void,
      on: (eventName, listener) =>
        Effect.sync(() => {
          listeners.set(eventName, listener as unknown as () => void);
        }),
    }),
  );
  yield* Effect.gen(function* () {
    const state = yield* DesktopState.DesktopState;
    yield* Ref.set(state.quitting, quitting);
    yield* DesktopLifecycle.make.register;
    listeners.get("window-all-closed")!();
    yield* Effect.yieldNow;
  }).pipe(Effect.scoped, Effect.provide(layer));
  return quits;
});

describe("the last window", () => {
  it.effect.each([
    ["darwin", false, 0],
    ["linux", false, 1],
    ["win32", false, 1],
    ["darwin", true, 0],
    ["linux", true, 0],
    ["win32", true, 0],
  ] as const)("on %s (quitting: %s) quits %i times", ([platform, quitting, quits]) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* closeLastWindow(platform, quitting), quits);
    }),
  );
});
