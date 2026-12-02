// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Runs beside the Effect runtime, not inside it.
import * as NodePath from "node:path";

import type * as Electron from "electron";

import { copy } from "./backgroundCopy.ts";
import {
  readBackgroundSettings,
  writeBackgroundSettings,
  type BackgroundSettings,
} from "./closeChoice.ts";
import {
  isAppPage,
  isAppWindow,
  KEEP_RUNNING_CHANNEL,
  ANSWER_CHANNEL,
  ASK_CHANNEL,
  isCloseAnswer,
  READ_CHANNEL,
  SHOW_CHANNEL,
  type CloseAnswer,
  SIGN_IN_CHANNEL,
  writeBridge,
  type BackgroundState,
} from "./settingsBridge.ts";
import { moveSignInEntry, setStartAtSignIn, startsAtSignIn } from "./signIn.ts";
import { readBots, switchBots, type ServerRequest, type TrayBots } from "./trayBots.ts";
import { TRAY_IMAGES } from "./trayImages.ts";

export const UPDATE_REMINDER_MS = 3 * 24 * 60 * 60_000;
export const HIDDEN_TICK_MS = 5_000;
/** The window and other devices pause bots too. */
const BOTS_TICK_MS = 30_000;
/** The server restarts within seconds; only a longer stop is worth a notification. */
const STOPPED_NOTICE_MS = 20_000;
/** Upstream opens its window when a restarted server is ready, well within this. */
const RESTART_WINDOW_MS = 30_000;
/** A server that stays up this long is fine again; a shorter life is still the same trouble. */
const STEADY_MS = 60_000;
/** A page that works answers at once; after this it counts as hung. */
export const PAGE_ANSWER_MS = 3_000;

type UpdateEvent = "update-available" | "update-downloaded" | "update-not-available";

export interface BackgroundOptions {
  readonly electron: Pick<
    typeof Electron,
    "app" | "BrowserWindow" | "Menu" | "Tray" | "dialog" | "ipcMain" | "nativeImage" | "session"
  >;
  /** electron-updater's shared updater; the check itself stays upstream's. */
  readonly onUpdateEvent: (event: UpdateEvent, listener: () => void) => unknown;
  readonly appOrigin: string;
  readonly userDataPath: string;
  readonly execPath: string;
  readonly nightly: boolean;
  /** Off in Peeps Dev, which must never write a sign-in entry. */
  readonly offerSignIn: boolean;
  readonly readServerPid: (stateDir: string) => number | null;
  readonly now: () => number;
  readonly every: (ms: number, run: () => void) => () => void;
  readonly after: (ms: number, run: () => void) => () => void;
  /** A sign-in's link back into the app, cleaned; upstream drops it while there is no window. */
  readonly returnLink: (value: string) => string | undefined;
}

/** What the lifecycle hook knows when the last window has closed. */
export interface HideRequest {
  readonly stateDir: string;
  /** The server already failed to start several times in a row. */
  readonly serverFailing: boolean;
  readonly openMain: () => Promise<unknown>;
  /** The server on this computer, with the window's own sign-in. Null where there is none. */
  readonly request: ServerRequest | null;
}

/** The question on the first close: first in the page, in a native box when the page stays silent. */
interface CloseQuestion {
  readonly window: Electron.BrowserWindow;
  readonly shown: "waiting" | "page" | "native";
  readonly stopWaiting: () => void;
}

interface Hidden extends HideRequest {
  readonly since: number;
  readonly stopTicking: () => void;
  serverPid: number | null;
  /** Not every server runs as a process on this Windows (WSL, or none at all). */
  readonly watchServer: boolean;
  serverChangedAt: number | null;
  unsteadySince: number | null;
  windowsToHide: number;
  trouble: { readonly kind: "stopped" | "restarted"; readonly at: number } | null;
  stoppedNoticeShown: boolean;
  remindedAt: number | null;
}

export function startBackground(options: BackgroundOptions) {
  const { electron, appOrigin, now } = options;
  const { app, BrowserWindow } = electron;
  const settingsPath = NodePath.join(options.userDataPath, "peeps-background.json");
  let settings = readBackgroundSettings(settingsPath);
  let hidden: Hidden | null = null;
  let closing = false;
  let question: CloseQuestion | null = null;
  let returnLink: string | null = null;
  let opening = false;
  let updateWaiting = false;
  let sessionEndingAt: number | null = null;
  let serverSeen = false;
  let request: ServerRequest | null = null;
  let bots: TrayBots | null = null;
  let stopAskingBots: (() => void) | null = null;
  const openedByPage = new WeakSet<Electron.BrowserWindow>();
  const isOwnWindow = (window: Electron.BrowserWindow) =>
    isAppWindow(window, appOrigin, openedByPage);
  const bridgeDirectory = NodePath.join(options.userDataPath, "peeps");

  const save = (next: BackgroundSettings) => {
    settings = next;
    try {
      writeBackgroundSettings(settingsPath, next);
    } catch {
      // The choice still holds until Peeps closes.
    }
  };

  const face = (alert: boolean) => {
    const key = options.nightly
      ? alert
        ? "nightlyAlert"
        : "nightly"
      : alert
        ? "stableAlert"
        : "stable";
    const image = electron.nativeImage.createEmpty();
    for (const [size, data] of Object.entries(TRAY_IMAGES[key])) {
      image.addRepresentation({
        scaleFactor: Number(size) / 16,
        dataURL: `data:image/png;base64,${data}`,
      });
    }
    return image;
  };

  const tray = new electron.Tray(face(false));

  const open = () => {
    if (closing) return;
    const existing = BrowserWindow.getAllWindows().find((window) => isOwnWindow(window));
    if (existing !== undefined && hidden === null) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }
    opening = true;
    // With a server that is down, activating opens nothing, so the window is asked for by name.
    // Activating still matters: it brings upstream's "could not start" window back.
    void hidden?.openMain().catch(() => undefined);
    app.emit("activate", {}, false);
  };

  const timeOfDay = (at: number) =>
    new Date(at).toLocaleTimeString(app.getSystemLocale(), { hour: "numeric", minute: "2-digit" });

  const render = () => {
    if (tray.isDestroyed()) return;
    const trouble = hidden?.trouble ?? null;
    const updateDue = hidden !== null && hidden.remindedAt !== null && updateWaiting;
    const troubleText =
      trouble === null
        ? null
        : trouble.kind === "stopped"
          ? copy.serverStopped(timeOfDay(trouble.at))
          : copy.serverRestarted(timeOfDay(trouble.at));
    tray.setImage(face(troubleText !== null || updateDue));
    tray.setToolTip(
      [copy.tooltip(), troubleText ?? (updateDue ? copy.openToUpdate() : null)]
        .filter((line) => line !== null)
        .join("\n"),
    );
    tray.setContextMenu(
      electron.Menu.buildFromTemplate([
        ...(troubleText === null
          ? []
          : [{ label: troubleText, enabled: false }, { type: "separator" as const }]),
        { label: updateDue ? copy.openToUpdate() : copy.open(), click: open },
        ...botsItem(),
        { type: "separator" },
        {
          label: copy.keepRunning(),
          type: "checkbox",
          checked: settings.close === "keep",
          click: (item) => setKeepRunning(item.checked),
        },
        { type: "separator" },
        { label: copy.quit(), click: () => app.quit() },
      ]),
    );
  };

  /** Known once Peeps was hidden: only then does the hook hand over the server's address. */
  const botsItem = (): Electron.MenuItemConstructorOptions[] => {
    if (bots === null || bots.running + bots.pausedWithAll === 0) return [];
    const click = bots.running > 0 ? ("pause-all" as const) : ("resume-all" as const);
    return [
      {
        label: click === "pause-all" ? copy.pauseAll() : copy.resumeAll(),
        click: () => {
          const ask = request;
          if (ask === null) return;
          void switchBots(ask, click).then((done) => {
            if (!done) balloon(copy.allFailedTitle(), copy.allFailedText());
            return askBots();
          });
        },
      },
    ];
  };

  const askBots = async () => {
    const ask = request;
    if (ask === null) return;
    const found = await readBots(ask);
    if (found?.running === bots?.running && found?.pausedWithAll === bots?.pausedWithAll) return;
    bots = found;
    render();
  };

  const setKeepRunning = (on: boolean) => {
    save({ ...settings, close: on ? "keep" : "close" });
    render();
    // Off means closing the window closes Peeps. Nothing is stopped behind the owner's back, so
    // the window comes back instead.
    if (!on && hidden !== null) open();
  };

  const setSignIn = (on: boolean) => {
    if (!options.offerSignIn) return;
    setStartAtSignIn(app, options.execPath, on);
    save({ ...settings, signInPath: on ? options.execPath : null });
  };

  const state = (): BackgroundState => ({
    close: settings.close,
    startAtSignIn: options.offerSignIn ? startsAtSignIn(app, options.execPath) : null,
  });

  const checkServer = (current: Hidden) => {
    if (!current.watchServer) return;
    const pid = options.readServerPid(current.stateDir);
    if (pid !== current.serverPid) {
      const steady =
        current.serverChangedAt === null || now() - current.serverChangedAt >= STEADY_MS;
      if (steady) {
        current.unsteadySince = now();
        current.stoppedNoticeShown = false;
      }
      current.serverPid = pid;
      current.serverChangedAt = now();
      current.windowsToHide = 1;
      current.trouble =
        pid === null
          ? { kind: "stopped", at: now() }
          : { kind: "restarted", at: current.trouble?.at ?? now() };
      render();
    }
    if (
      current.trouble?.kind === "stopped" &&
      !current.stoppedNoticeShown &&
      now() - (current.unsteadySince ?? now()) >= STOPPED_NOTICE_MS
    ) {
      current.stoppedNoticeShown = true;
      balloon(copy.stoppedTitle(), copy.stoppedText());
    }
  };

  const checkUpdate = (current: Hidden) => {
    if (!updateWaiting || now() - current.since < UPDATE_REMINDER_MS) return;
    if (current.remindedAt !== null && now() - current.remindedAt < UPDATE_REMINDER_MS) return;
    current.remindedAt = now();
    render();
    balloon(copy.updateTitle(), copy.updateText());
  };

  const balloon = (title: string, content: string) => {
    if (!tray.isDestroyed()) {
      tray.displayBalloon({ title, content, icon: face(true), iconType: "custom" });
    }
  };

  const leaveHidden = () => {
    opening = false;
    if (hidden === null) return;
    hidden.stopTicking();
    hidden = null;
    render();
  };

  /**
   * Upstream opens one window again after a server stops or restarts. Hidden means nobody asked for
   * it. Only the first one per change, so a window opened by a shortcut or the command line stays.
   */
  const isUnaskedRestartWindow = () => {
    if (hidden === null || opening || !hidden.watchServer) return false;
    checkServer(hidden);
    if (hidden.windowsToHide === 0) return false;
    const recent =
      hidden.serverPid === null ||
      (hidden.serverChangedAt !== null && now() - hidden.serverChangedAt < RESTART_WINDOW_MS);
    if (!recent) return false;
    hidden.windowsToHide -= 1;
    return true;
  };

  const answerClose = (window: Electron.BrowserWindow, answer: CloseAnswer, signIn: boolean) => {
    question = null;
    if (closing || answer === "cancel") return;
    if (options.offerSignIn && signIn !== startsAtSignIn(app, options.execPath)) setSignIn(signIn);
    save({ ...settings, close: answer });
    render();
    if (answer === "close") app.quit();
    else if (!window.isDestroyed()) window.close();
  };

  const askNatively = (window: Electron.BrowserWindow) => {
    question = { window, shown: "native", stopWaiting: () => undefined };
    void electron.dialog
      .showMessageBox(window, {
        type: "none",
        title: copy.tooltip(),
        message: copy.popupTitle(),
        detail: copy.popupText(),
        buttons: [copy.popupKeep(), copy.popupClose()],
        defaultId: 0,
        // Not a button: Esc and X leave the window open and ask again next time.
        cancelId: 2,
        noLink: true,
        ...(options.offerSignIn
          ? {
              checkboxLabel: copy.popupSignIn(),
              checkboxChecked: startsAtSignIn(app, options.execPath),
            }
          : {}),
      })
      .then(
        ({ response, checkboxChecked }) =>
          answerClose(
            window,
            response === 0 ? "keep" : response === 1 ? "close" : "cancel",
            checkboxChecked,
          ),
        () => {
          question = null;
        },
      );
  };

  const askBeforeClosing = (window: Electron.BrowserWindow) => {
    if (question?.shown === "native") return;
    if (question?.shown === "waiting" && question.window === window) return;
    question?.stopWaiting();
    if (window.isMinimized()) window.restore();
    window.focus();
    // Asked again by each press on X, so a page that hung after it showed the question is noticed.
    const stopWaiting = options.after(PAGE_ANSWER_MS, () => {
      if (question?.window !== window || question.shown === "native") return;
      if (closing || window.isDestroyed()) question = null;
      else askNatively(window);
    });
    question = { window, shown: "waiting", stopWaiting };
    window.webContents.send(
      ASK_CHANNEL,
      options.offerSignIn ? startsAtSignIn(app, options.execPath) : null,
    );
  };

  /** The question this page was asked, unless it was answered or a native box took over. */
  const questionFor = (contents: Electron.WebContents) =>
    question !== null &&
    question.shown !== "native" &&
    !question.window.isDestroyed() &&
    question.window.webContents === contents
      ? question
      : null;

  const pageCanShow = (contents: Electron.WebContents, can: boolean): boolean => {
    const asked = questionFor(contents);
    if (asked === null) return false;
    asked.stopWaiting();
    if (!can) {
      askNatively(asked.window);
      return false;
    }
    question = { ...asked, shown: "page" };
    return true;
  };

  const onClose = (event: { preventDefault: () => void }, window: Electron.BrowserWindow) => {
    const sessionEnding = sessionEndingAt !== null && now() - sessionEndingAt < 30_000;
    if (closing || sessionEnding || settings.close !== "ask") return;
    if (!isOwnWindow(window)) return;
    const others = BrowserWindow.getAllWindows().some(
      (other) => other !== window && isOwnWindow(other),
    );
    if (others) return;
    event.preventDefault();
    askBeforeClosing(window);
  };

  const watchWindow = (window: Electron.BrowserWindow) => {
    try {
      writeBridge(bridgeDirectory, appOrigin);
    } catch {
      // The page then has no switches, or the ones written before.
    }
    window.webContents.on("did-create-window", (child) => openedByPage.add(child));
    window.on("close", (event) => onClose(event, window));
    // A dialog goes with its page. While still waiting, the native box comes instead.
    const pageGone = () => {
      if (question?.window === window && question.shown === "page") question = null;
    };
    window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) pageGone();
    });
    window.webContents.on("render-process-gone", pageGone);
    window.on("closed", () => {
      if (question?.window !== window) return;
      question.stopWaiting();
      question = null;
    });
    window.on("show", () => {
      leaveHidden();
      if (returnLink === null || !isOwnWindow(window)) return;
      const argv = [returnLink];
      returnLink = null;
      // Upstream knows how to follow it, now that there is a window.
      app.emit("second-instance", {}, argv, "", null);
    });
    // Windows may ask every window to close while it shuts down; the popup must not stop that.
    window.on("query-session-end", () => {
      sessionEndingAt = now();
    });
    window.on("session-end", () => {
      closing = true;
    });
    // Registered before upstream's own listener, which would show the window.
    window.once("ready-to-show", () => {
      if (isUnaskedRestartWindow() && !window.isDestroyed()) window.destroy();
    });
  };

  const answer = <A>(
    channel: string,
    handle: (value: unknown, sender: Electron.WebContents, extra: unknown) => A,
  ) =>
    electron.ipcMain.handle(channel, (event, value: unknown, extra: unknown) => {
      if (
        !isAppPage(
          event,
          appOrigin,
          (contents) => BrowserWindow.fromWebContents(contents),
          openedByPage,
        )
      ) {
        throw new Error(`Rejected ${channel} from a page that is not the app.`);
      }
      return handle(value, event.sender, extra);
    });

  const requireBoolean = (value: unknown): boolean => {
    if (typeof value !== "boolean") throw new Error("Expected on or off.");
    return value;
  };

  for (const window of BrowserWindow.getAllWindows()) watchWindow(window);
  app.on("browser-window-created", (_event, window) => watchWindow(window));
  app.on("before-quit", () => {
    closing = true;
  });
  app.on("will-quit", () => {
    if (!tray.isDestroyed()) tray.destroy();
  });
  app.on("second-instance", (_event, argv) => {
    if (hidden === null) return;
    returnLink = argv.map(options.returnLink).find((link) => link !== undefined) ?? null;
    open();
  });
  tray.on("click", open);
  tray.on("balloon-click", open);
  options.onUpdateEvent("update-available", () => {
    updateWaiting = true;
  });
  options.onUpdateEvent("update-downloaded", () => {
    updateWaiting = true;
  });
  options.onUpdateEvent("update-not-available", () => {
    updateWaiting = false;
    render();
  });
  answer(READ_CHANNEL, state);
  answer(SHOW_CHANNEL, (can, sender) => pageCanShow(sender, requireBoolean(can)));
  answer(ANSWER_CHANNEL, (value, sender, signIn) => {
    if (!isCloseAnswer(value)) throw new Error("Not an answer to the question.");
    const start = requireBoolean(signIn);
    const asked = questionFor(sender);
    if (asked?.shown === "page") answerClose(asked.window, value, start);
  });
  answer(KEEP_RUNNING_CHANNEL, (on) => {
    setKeepRunning(requireBoolean(on));
    return state();
  });
  answer(SIGN_IN_CHANNEL, (on) => {
    setSignIn(requireBoolean(on));
    return state();
  });
  try {
    electron.session.defaultSession.registerPreloadScript({
      type: "frame",
      filePath: writeBridge(bridgeDirectory, appOrigin),
    });
  } catch {
    // Settings then shows no switches; the tray still has them.
  }
  if (
    options.offerSignIn &&
    settings.signInPath !== null &&
    settings.signInPath !== options.execPath
  ) {
    moveSignInEntry(app, settings.signInPath, options.execPath);
    save({ ...settings, signInPath: options.execPath });
  }
  render();

  return {
    /** Takes the icon away at once; a process that just ends leaves it behind until hovered. */
    removeTray: () => {
      if (!tray.isDestroyed()) tray.destroy();
    },
    /** Called when the last window has closed: true keeps Peeps running without one. */
    hide: (asked: HideRequest): boolean => {
      if (closing || tray.isDestroyed() || settings.close !== "keep") return false;
      // A link nobody followed would otherwise open its page hours later.
      if (hidden === null) returnLink = null;
      hidden?.stopTicking();
      // A click that came while an unasked window was being taken away still counts.
      if (hidden === null) opening = false;
      const serverPid = options.readServerPid(asked.stateDir);
      serverSeen ||= serverPid !== null;
      const current: Hidden = {
        ...asked,
        since: hidden?.since ?? now(),
        serverPid,
        watchServer: serverSeen || asked.serverFailing,
        serverChangedAt: hidden?.serverChangedAt ?? null,
        unsteadySince: hidden?.unsteadySince ?? (serverPid === null ? now() : null),
        windowsToHide: hidden?.windowsToHide ?? (serverPid === null ? 1 : 0),
        trouble:
          hidden?.trouble ??
          (serverPid === null && (serverSeen || asked.serverFailing)
            ? { kind: "stopped", at: now() }
            : null),
        stoppedNoticeShown: hidden?.stoppedNoticeShown ?? false,
        remindedAt: hidden?.remindedAt ?? null,
        stopTicking: options.every(HIDDEN_TICK_MS, () => {
          if (hidden === null) return;
          checkServer(hidden);
          checkUpdate(hidden);
        }),
      };
      hidden = current;
      request = asked.request;
      if (request !== null) {
        stopAskingBots ??= options.every(BOTS_TICK_MS, () => void askBots());
        void askBots();
      }
      render();
      return true;
    },
  };
}
