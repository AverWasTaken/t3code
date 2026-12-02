// @effect-diagnostics globalDate:off globalTimers:off -- The tray runs beside the Effect runtime.
// The one line upstream's window lifecycle calls (apps/desktop/src/app/DesktopLifecycle.ts). Loading
// this module also starts the tray, so no second line is needed. Windows only: everywhere else
// nothing here runs and `keepRunning` is false.
import { providerAuthReturnUrl } from "@t3tools/shared/providerAuthReturnUrl";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Electron from "electron";
import { autoUpdater } from "electron-updater";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { startBackground } from "./backgroundApp.ts";
import { readServerPid } from "./serverPid.ts";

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
  return current.hide({
    stateDir: environment.stateDir,
    serverFailing: startup._tag === "Failing",
    openMain: () => runPromise(desktopWindow.revealOrCreateMain),
  });
});

export const keepRunning = Effect.suspend(() => keepRunningWith(background));
