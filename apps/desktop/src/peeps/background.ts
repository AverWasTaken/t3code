// @effect-diagnostics globalDate:off globalTimers:off globalFetch:off -- The tray runs beside the Effect runtime.
// The one line upstream's window lifecycle calls (apps/desktop/src/app/DesktopLifecycle.ts). Loading
// this module also starts the tray, so no second line is needed. Windows only: everywhere else
// nothing here runs and `keepRunning` is false.
import { providerAuthReturnUrl } from "@t3tools/shared/providerAuthReturnUrl";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Electron from "electron";
import { autoUpdater } from "electron-updater";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { startBackground } from "./backgroundApp.ts";
import { readServerPid } from "./serverPid.ts";
import type { ServerRequest } from "./trayBots.ts";

/**
 * Peeps Dev runs unpackaged: closing its window must still exit, so its launcher can update it and
 * see it end. PEEPS_BACKGROUND_TEST=1 turns the tray on there for testing, without a sign-in entry.
 */
export function backgroundWanted(input: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly testSwitch: string | undefined;
}): boolean {
  return input.platform === "win32" && (input.isPackaged || input.testSwitch === "1");
}

let background: ReturnType<typeof startBackground> | null = null;

const start = () => {
  // A second start has no lock and is about to quit.
  if (!Electron.app.hasSingleInstanceLock()) return;
  const appOrigin = ElectronProtocol.getDesktopOrigin(!Electron.app.isPackaged);
  const started = startBackground({
    electron: Electron,
    onUpdateEvent: (event, listener) => autoUpdater.on(event, listener),
    appOrigin,
    userDataPath: Electron.app.getPath("userData"),
    execPath: process.execPath,
    nightly: Electron.app.getVersion().includes("-nightly."),
    offerSignIn: Electron.app.isPackaged,
    readServerPid,
    now: () => Date.now(),
    returnLink: (value) => {
      const link = providerAuthReturnUrl(value);
      return link?.startsWith(`${appOrigin}/`) ? link : undefined;
    },
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    every: (ms, run) => {
      const timer = setInterval(run, ms);
      return () => clearInterval(timer);
    },
  });
  background = started;
  // app.exit(), as in a relaunch, skips will-quit.
  process.once("exit", started.removeTray);
};

// Upstream's tests load this file outside Electron, some with a mock that has no `app`.
if (
  process.versions.electron !== undefined &&
  backgroundWanted({
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs at import, before any Effect runtime.
    platform: process.platform,
    isPackaged: Electron.app.isPackaged,
    testSwitch: process.env.PEEPS_BACKGROUND_TEST,
  })
) {
  void Electron.app.whenReady().then(start);
}

/** Only to the server this app started, with the sign-in its window uses. */
const serverRequest =
  (connect: () => Promise<{ readonly base: URL; readonly token: string } | null>): ServerRequest =>
  async (method, path) => {
    const server = await connect();
    if (server === null) return null;
    const response = await fetch(new URL(path, server.base), {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Bearer ${server.token}`,
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    return response.ok ? await response.json() : null;
  };

/** True when Peeps stays on in the tray after its last window closed. */
export const keepRunningWith = Effect.fn("peeps.background.keepRunning")(function* (
  current: Pick<ReturnType<typeof startBackground>, "hide"> | null,
) {
  if (current === null) return false;
  const state = yield* DesktopState.DesktopState;
  if (yield* Ref.get(state.quitting)) return false;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  const startup = yield* SubscriptionRef.get(state.primaryBackendStartup);
  // In the app's own runtime these are there; upstream's lifecycle does not ask for them.
  const auth = yield* Effect.serviceOption(DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth);
  const pool = yield* Effect.serviceOption(DesktopBackendPool.DesktopBackendPool);
  const server =
    Option.isNone(auth) || Option.isNone(pool)
      ? null
      : Effect.gen(function* () {
          const primary = yield* pool.value.primary;
          const config = yield* primary.currentConfig;
          if (Option.isNone(config)) return null;
          return { base: config.value.httpBaseUrl, token: yield* auth.value.getBearerToken };
        }).pipe(Effect.timeout("10 seconds"));
  return current.hide({
    stateDir: environment.stateDir,
    serverFailing: startup._tag === "Failing",
    openMain: () => runPromise(desktopWindow.revealOrCreateMain),
    request: server === null ? null : serverRequest(() => runPromise(server)),
  });
});

export const keepRunning = Effect.suspend(() => keepRunningWith(background));
