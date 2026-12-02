// @effect-diagnostics nodeBuiltinImport:off -- The tests read the files the tray writes.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type * as Electron from "electron";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  HIDDEN_TICK_MS,
  PAGE_ANSWER_MS,
  startBackground,
  UPDATE_REMINDER_MS,
} from "./backgroundApp.ts";
import { SIGN_IN_ENTRY } from "./signIn.ts";

type Listener = (...args: any[]) => void;

class Emitter {
  readonly listeners = new Map<string, Listener[]>();
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  once(event: string, listener: Listener) {
    return this.on(event, listener);
  }
  emit(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
    return this.listeners.has(event);
  }
}

const ORIGIN = "peeps://app";
const EXE = "C:\\Users\\jo\\AppData\\Local\\Programs\\peeps\\Peeps.exe";
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) NodeFS.rmSync(directory, { recursive: true });
});

interface SignInEntry {
  readonly name: string;
  readonly path: string;
  readonly scope: string;
  readonly enabled: boolean;
}

function setUp(
  input: {
    readonly saved?: unknown;
    readonly offerSignIn?: boolean;
    readonly entries?: readonly SignInEntry[];
  } = {},
) {
  const userDataPath = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "peeps-background-"));
  directories.push(userDataPath);
  const settingsPath = NodePath.join(userDataPath, "peeps-background.json");
  if (input.saved !== undefined) {
    NodeFS.writeFileSync(
      settingsPath,
      typeof input.saved === "string" ? input.saved : JSON.stringify(input.saved),
    );
  }
  const windows: FakeWindow[] = [];
  let nextWindowId = 1;
  class FakeWindow extends Emitter {
    readonly id = nextWindowId++;
    destroyed = false;
    parent: unknown = null;
    focused = 0;
    readonly contents = new Emitter();
    readonly sent: [string, boolean | null][] = [];
    minimized = false;
    readonly mainFrame: { url: string };
    readonly webContents: any;
    constructor(url: string) {
      super();
      this.mainFrame = { url };
      this.webContents = {
        getURL: () => url,
        getType: () => "window",
        mainFrame: this.mainFrame,
        owner: this,
        send: (channel: string, startAtSignIn: boolean | null) =>
          this.sent.push([channel, startAtSignIn]),
        on: (event: string, listener: Listener) => this.contents.on(event, listener),
      };
    }
    isDestroyed = () => this.destroyed;
    isMinimized = () => this.minimized;
    restore = () => {
      this.minimized = false;
    };
    getParentWindow = () => this.parent;
    show = () => undefined;
    focus = () => {
      this.focused += 1;
    };
    /** What Electron does when the person presses X. */
    close = () => {
      let prevented = false;
      this.emit("close", {
        preventDefault: () => {
          prevented = true;
        },
      });
      if (!prevented) this.destroy();
    };
    destroy = () => {
      this.destroyed = true;
      windows.splice(windows.indexOf(this), 1);
    };
  }
  const entries: SignInEntry[] = [...(input.entries ?? [])];
  const app = Object.assign(new Emitter(), {
    quit: vi.fn(),
    getSystemLocale: () => "en-US",
    getLoginItemSettings: ({ path }: { path: string }) => ({
      launchItems: entries.filter((entry) => entry.path === path),
    }),
    setLoginItemSettings: vi.fn((next: any) => {
      const at = entries.findIndex((entry) => entry.name === next.name);
      if (at >= 0) entries.splice(at, 1);
      if (next.openAtLogin) {
        entries.push({ name: next.name, path: next.path, scope: "user", enabled: next.enabled });
      }
    }),
  });
  const trays: any[] = [];
  class FakeTray extends Emitter {
    destroyed = false;
    tooltip = "";
    menu: any[] = [];
    balloons: any[] = [];
    constructor() {
      super();
      trays.push(this);
    }
    isDestroyed = () => this.destroyed;
    destroy = () => {
      this.destroyed = true;
    };
    setImage = () => undefined;
    setToolTip = (text: string) => {
      this.tooltip = text;
    };
    setContextMenu = (menu: any[]) => {
      this.menu = menu;
    };
    displayBalloon = (balloon: any) => {
      this.balloons.push(balloon);
    };
  }
  const handlers = new Map<string, (event: any, ...values: any[]) => unknown>();
  const answers: { response: number; checkboxChecked: boolean }[] = [];
  const dialogs: any[] = [];
  let clock = 1_800_000_000_000;
  const ticks = new Set<() => void>();
  const waits = new Set<{ at: number; run: () => void }>();
  const server = { pid: 100 as number | null };
  const updates = new Emitter();
  const preloads: string[] = [];
  const background = startBackground({
    electron: {
      app,
      BrowserWindow: {
        getAllWindows: () => [...windows],
        fromWebContents: (contents: any) => contents.owner ?? null,
      },
      Menu: { buildFromTemplate: (template: any[]) => template },
      Tray: FakeTray,
      dialog: {
        showMessageBox: async (_window: unknown, options: unknown) => {
          dialogs.push(options);
          return answers.shift() ?? new Promise(() => undefined);
        },
      },
      ipcMain: { handle: (channel: string, handler: any) => handlers.set(channel, handler) },
      nativeImage: { createEmpty: () => ({ addRepresentation: () => undefined }) },
      session: {
        defaultSession: {
          registerPreloadScript: ({ filePath }: { filePath: string }) => preloads.push(filePath),
        },
      },
    } as unknown as typeof Electron,
    onUpdateEvent: (event, listener) => updates.on(event, listener),
    appOrigin: ORIGIN,
    userDataPath,
    execPath: EXE,
    nightly: false,
    offerSignIn: input.offerSignIn ?? true,
    readServerPid: () => server.pid,
    now: () => clock,
    returnLink: (value) => (value.startsWith(`${ORIGIN}/settings/`) ? value : undefined),
    after: (ms, run) => {
      const waiting = { at: clock + ms, run };
      waits.add(waiting);
      return () => waits.delete(waiting);
    },
    every: (_ms, run) => {
      ticks.add(run);
      return () => ticks.delete(run);
    },
  });
  const tray = trays[0]!;
  return {
    app,
    answers,
    background,
    dialogs,
    entries,
    handlers,
    preloads,
    server,
    ticks,
    tray,
    updates,
    windows,
    saved: () => JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")) as Record<string, unknown>,
    advance: (ms: number) => {
      clock += ms;
      for (const tick of ticks) tick();
      for (const waiting of waits) {
        if (waiting.at > clock) continue;
        waits.delete(waiting);
        waiting.run();
      }
    },
    /** A page that shows no question, as on a page that is still loading: the native box. */
    closeNatively: (window: FakeWindow) => {
      window.close();
      for (const waiting of waits) {
        waits.delete(waiting);
        waiting.run();
      }
    },
    page: (window: FakeWindow, channel: string, ...values: unknown[]) =>
      handlers.get(`peeps:background:${channel}`)!(
        { sender: window.webContents, senderFrame: window.mainFrame },
        ...values,
      ),
    openWindow: (url = `${ORIGIN}/chat`) => {
      const window = new FakeWindow(url);
      windows.push(window);
      app.emit("browser-window-created", {}, window);
      return window;
    },
    item: (label: string) => tray.menu.find((entry: any) => entry.label === label),
    hide: (
      request: {
        serverFailing?: boolean;
        openMain?: () => Promise<unknown>;
        request?: (method: "GET" | "POST", path: string) => Promise<unknown>;
      } = {},
    ) =>
      background.hide({
        request: request.request ?? null,
        stateDir: "state",
        serverFailing: request.serverFailing ?? false,
        openMain: request.openMain ?? (async () => undefined),
      }),
  };
}

const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

describe("pausing all bots", () => {
  const bot = (paused: unknown) => ({ projectId: "p", paused });
  const server = (bots: unknown[]) => {
    const state = { bots, answers: [] as string[], fails: false };
    return {
      state,
      request: async (method: string, path: string) => {
        state.answers.push(`${method} ${path}`);
        if (state.fails) throw new Error("gone");
        if (method === "GET") return { peeps: 1, state: "ready", bots: state.bots };
        const all = path.endsWith("pause-all") && !path.endsWith("resume-all");
        state.bots = state.bots.map(() => bot(all ? { reason: "all" } : null));
        return { peeps: 1, state: "ready", result: "ok" };
      },
    };
  };
  const PAUSE = "Pause all bots on this PC";
  const RESUME = "Resume all bots on this PC";

  it("is offered once Peeps was hidden, and asks the server itself", async () => {
    const t = setUp({ saved: { close: "keep" } });
    const { state, request } = server([bot(null), bot({ reason: "limit" })]);
    expect(t.item(PAUSE)).toBeUndefined();
    t.hide({ request });
    await settle();
    t.item(PAUSE).click();
    await settle();
    await settle();
    expect(state.answers).toContain("POST /api/peeps/pause-all");
    expect(t.item(PAUSE)).toBeUndefined();
    t.item(RESUME).click();
    await settle();
    await settle();
    expect(state.answers).toContain("POST /api/peeps/resume-all");
    expect(t.item(PAUSE)).toBeDefined();
  });

  it("is not there without bots, on an older server, or without a server", async () => {
    for (const request of [
      server([]).request,
      // Paused by hand or by a limit: not what this switch is about.
      server([bot({ reason: "limit" })]).request,
      async () => "<!doctype html>",
      async () => ({ bots: [bot(null)] }),
      async () => Promise.reject(new Error("down")),
      undefined,
    ]) {
      const t = setUp({ saved: { close: "keep" } });
      t.hide(request === undefined ? {} : { request: request as never });
      await settle();
      expect(t.item(PAUSE)).toBeUndefined();
      expect(t.item(RESUME)).toBeUndefined();
    }
  });

  it("says when it did not work", async () => {
    const t = setUp({ saved: { close: "keep" } });
    const { state, request } = server([bot(null)]);
    t.hide({ request });
    await settle();
    state.fails = true;
    t.item(PAUSE).click();
    await settle();
    await settle();
    expect(JSON.stringify(t.tray.balloons)).toContain("didn't work");
  });
});

describe("the question in the page", () => {
  const asked = (input: Parameters<typeof setUp>[0] = {}) => {
    const t = setUp(input);
    const window = t.openWindow();
    window.close();
    return { t, window };
  };

  it("asks the page first, with the tick as it is, and waits for the owner", () => {
    const { t, window } = asked();
    expect(window.destroyed).toBe(false);
    expect(window.sent).toEqual([["peeps:background:ask-close", false]]);
    expect(t.page(window, "can-show-close-question", true)).toBe(true);
    t.advance(60 * 60_000);
    expect(t.dialogs).toEqual([]);
    expect(t.app.quit).not.toHaveBeenCalled();
  });

  it("keeps running with the tick", () => {
    const { t, window } = asked();
    t.page(window, "can-show-close-question", true);
    t.page(window, "answer-close-question", "keep", true);
    expect(window.destroyed).toBe(true);
    expect(t.saved()).toEqual({ close: "keep", signInPath: EXE });
    expect(t.hide()).toBe(true);
  });

  it("closes Peeps, and leaves it open on cancel", () => {
    const closing = asked();
    closing.t.page(closing.window, "can-show-close-question", true);
    closing.t.page(closing.window, "answer-close-question", "close", false);
    expect(closing.t.app.quit).toHaveBeenCalledOnce();
    const { t, window } = asked();
    t.page(window, "can-show-close-question", true);
    t.page(window, "answer-close-question", "cancel", true);
    expect(window.destroyed).toBe(false);
    expect(t.entries).toEqual([]);
    window.close();
    expect(window.sent).toHaveLength(2);
  });

  it("falls back at once when the page has no question to show", () => {
    const { t, window } = asked();
    expect(t.page(window, "can-show-close-question", false)).toBe(false);
    expect(t.dialogs).toHaveLength(1);
    t.advance(PAGE_ANSWER_MS);
    expect(t.dialogs).toHaveLength(1);
  });

  it("falls back when the page is silent, and then no longer lets it show one", () => {
    const { t, window } = asked();
    t.advance(PAGE_ANSWER_MS - 1);
    expect(t.dialogs).toEqual([]);
    t.advance(1);
    expect(t.dialogs).toHaveLength(1);
    expect(t.page(window, "can-show-close-question", true)).toBe(false);
    t.page(window, "answer-close-question", "close", true);
    expect(t.app.quit).not.toHaveBeenCalled();
    expect(t.entries).toEqual([]);
  });

  it("notices a page that hangs after it showed the question, on the next X", () => {
    const { t, window } = asked();
    t.page(window, "can-show-close-question", true);
    window.close();
    expect(window.sent).toHaveLength(2);
    t.advance(PAGE_ANSWER_MS);
    expect(t.dialogs).toHaveLength(1);
  });

  it("comes in time however often X is pressed", () => {
    const { t, window } = asked();
    t.advance(PAGE_ANSWER_MS - 100);
    window.close();
    t.advance(100);
    expect(t.dialogs).toHaveLength(1);
  });

  it.each(["reload", "crash"])("takes no answer after a %s of the page that showed it", (what) => {
    const { t, window } = asked();
    t.page(window, "can-show-close-question", true);
    const sameDocument = { isMainFrame: true, isSameDocument: true };
    window.contents.emit("did-start-navigation", sameDocument);
    if (what === "crash") window.contents.emit("render-process-gone");
    else window.contents.emit("did-start-navigation", { ...sameDocument, isSameDocument: false });
    t.page(window, "answer-close-question", "close", true);
    expect(t.app.quit).not.toHaveBeenCalled();
    expect(t.entries).toEqual([]);
    window.close();
    expect(window.sent).toHaveLength(2);
  });

  it("still asks in the native box when the page reloads before it answered", () => {
    const { t, window } = asked();
    window.contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    t.advance(PAGE_ANSWER_MS);
    expect(t.dialogs).toHaveLength(1);
  });

  it("asks nobody once the window is gone", () => {
    const { t, window } = asked();
    window.destroy();
    window.emit("closed");
    t.advance(PAGE_ANSWER_MS);
    expect(t.dialogs).toEqual([]);
  });

  it("stays quiet when Peeps quits meanwhile", () => {
    const { t } = asked();
    t.app.emit("before-quit");
    t.advance(PAGE_ANSWER_MS);
    expect(t.dialogs).toEqual([]);
  });

  it("brings a minimized window back to ask", () => {
    const t = setUp();
    const window = t.openWindow();
    window.minimized = true;
    window.close();
    expect(window.minimized).toBe(false);
    expect(window.focused).toBe(1);
  });

  it("takes no answer it did not ask for, from another window, or of another kind", () => {
    const unasked = setUp();
    const open = unasked.openWindow();
    unasked.page(open, "answer-close-question", "close", true);
    expect(unasked.page(open, "can-show-close-question", true)).toBe(false);
    expect(unasked.app.quit).not.toHaveBeenCalled();
    expect(unasked.dialogs).toEqual([]);

    const { t, window } = asked();
    const other = t.openWindow();
    expect(t.page(other, "can-show-close-question", true)).toBe(false);
    t.page(window, "answer-close-question", "close", true);
    expect(t.page(window, "can-show-close-question", true)).toBe(true);
    t.page(other, "answer-close-question", "close", true);
    for (const [answer, tick] of [
      ["quit", true],
      ["close", "yes"],
      [{}, true],
      ["keep", undefined],
    ]) {
      expect(() => t.page(window, "answer-close-question", answer, tick)).toThrow();
    }
    expect(t.app.quit).not.toHaveBeenCalled();
    expect(t.entries).toEqual([]);
  });
});

describe("the native question on the first close", () => {
  it("asks, keeps the window open meanwhile, and asks once", async () => {
    const t = setUp();
    const window = t.openWindow();
    t.closeNatively(window);
    t.closeNatively(window);
    expect(window.destroyed).toBe(false);
    expect(t.dialogs).toHaveLength(1);
    expect(t.dialogs[0]).toMatchObject({
      message: "Keep your bots running after you close this window?",
      buttons: ["Keep bots running", "Close and stop bots"],
      checkboxChecked: false,
    });
    await settle();
  });

  it("keeps running, remembers it and leaves the sign-in entry alone", async () => {
    const t = setUp();
    t.answers.push({ response: 0, checkboxChecked: false });
    const window = t.openWindow();
    t.closeNatively(window);
    await settle();
    expect(window.destroyed).toBe(true);
    expect(t.saved()).toEqual({ close: "keep", signInPath: null });
    expect(t.entries).toEqual([]);
    expect(t.hide()).toBe(true);
    t.openWindow().close();
    expect(t.dialogs).toHaveLength(1);
    expect(t.app.quit).not.toHaveBeenCalled();
  });

  it("closes Peeps when told to, and never asks again", async () => {
    const t = setUp();
    t.answers.push({ response: 1, checkboxChecked: false });
    t.closeNatively(t.openWindow());
    await settle();
    expect(t.app.quit).toHaveBeenCalledOnce();
    expect(t.saved()).toMatchObject({ close: "close" });
    expect(t.hide()).toBe(false);
  });

  it("writes the sign-in entry only when ticked", async () => {
    const t = setUp();
    t.answers.push({ response: 0, checkboxChecked: true });
    t.closeNatively(t.openWindow());
    await settle();
    expect(t.entries).toEqual([{ name: SIGN_IN_ENTRY, path: EXE, scope: "user", enabled: true }]);
    expect(t.saved()).toEqual({ close: "keep", signInPath: EXE });
  });

  it("changes nothing when dismissed with Esc or X", async () => {
    const t = setUp();
    t.answers.push({ response: 2, checkboxChecked: true });
    const window = t.openWindow();
    t.closeNatively(window);
    await settle();
    expect(window.destroyed).toBe(false);
    expect(t.entries).toEqual([]);
    expect(t.hide()).toBe(false);
    t.closeNatively(window);
    expect(t.dialogs).toHaveLength(2);
  });

  it("asks only for the last app window, not for popups or other windows", () => {
    const t = setUp();
    const first = t.openWindow();
    const second = t.openWindow();
    first.close();
    expect(first.destroyed).toBe(true);
    const splash = t.openWindow("data:text/html,splash");
    splash.close();
    // Electron gives a window that a page opened no parent.
    const popup = t.openWindow();
    second.contents.emit("did-create-window", popup);
    popup.close();
    expect(t.dialogs).toEqual([]);
    t.closeNatively(second);
    expect(t.dialogs).toHaveLength(1);
  });

  it("stays out of the way of a quit and of Windows signing out", () => {
    const signingOut = setUp();
    const open = signingOut.openWindow();
    open.emit("query-session-end", {});
    signingOut.closeNatively(open);
    expect(open.destroyed).toBe(true);
    const quitting = setUp();
    quitting.app.emit("before-quit");
    quitting.closeNatively(quitting.openWindow());
    expect([...signingOut.dialogs, ...quitting.dialogs]).toEqual([]);
    expect(quitting.hide()).toBe(false);
  });

  it("offers no sign-in entry in Peeps Dev and never writes one", async () => {
    const t = setUp({ offerSignIn: false });
    t.answers.push({ response: 0, checkboxChecked: true });
    const window = t.openWindow();
    t.closeNatively(window);
    await settle();
    expect(t.dialogs[0]).not.toHaveProperty("checkboxLabel");
    const next = t.openWindow();
    const fromPage = { sender: next.webContents, senderFrame: next.mainFrame };
    expect(t.handlers.get("peeps:background:set-start-at-sign-in")!(fromPage, true)).toEqual({
      close: "keep",
      startAtSignIn: null,
    });
    expect(t.app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it("asks again when the saved choice cannot be read", () => {
    const t = setUp({ saved: "{ not json" });
    t.closeNatively(t.openWindow());
    expect(t.dialogs).toHaveLength(1);
  });
});

describe("the tray", () => {
  it("opens the window on a click, a second start and Open Peeps", () => {
    const t = setUp({ saved: { close: "keep" } });
    const openMain = vi.fn(async () => undefined);
    const activated = vi.fn();
    t.app.on("activate", activated);
    t.hide({ openMain });
    t.tray.emit("click");
    t.app.emit("second-instance", {}, ["Peeps.exe"]);
    t.item("Open Peeps").click();
    expect(openMain).toHaveBeenCalledTimes(3);
    expect(activated).toHaveBeenCalledTimes(3);
    const window = t.openWindow();
    window.emit("show");
    t.tray.emit("click");
    expect(openMain).toHaveBeenCalledTimes(3);
    expect(window.focused).toBe(1);
  });

  it("follows a sign-in's link back once there is a window, and only then", () => {
    const t = setUp({ saved: { close: "keep" } });
    const link = `${ORIGIN}/settings/providers`;
    const seen: unknown[] = [];
    t.hide();
    t.app.emit("second-instance", {}, ["Peeps.exe", "--flag", link]);
    t.app.on("second-instance", (_event: unknown, argv: unknown) => seen.push(argv));
    const splash = t.openWindow("data:text/html,splash");
    splash.emit("show");
    expect(seen).toEqual([]);
    const window = t.openWindow();
    window.emit("show");
    window.emit("show");
    expect(seen).toEqual([[link]]);
    t.hide();
    t.app.emit("second-instance", {}, ["Peeps.exe", "https://evil.example/settings/providers"]);
    t.openWindow().emit("show");
    expect(seen).toHaveLength(2);
    // Nobody saw a page in between, so the link is not followed later.
    t.hide();
    t.app.emit("second-instance", {}, ["Peeps.exe", link]);
    t.openWindow("data:text/html,splash").emit("show");
    t.hide();
    t.openWindow().emit("show");
    expect(seen).toHaveLength(3);
  });

  it("turns keeping on and off, and off while hidden brings the window back", () => {
    const t = setUp({ saved: { close: "keep" } });
    const openMain = vi.fn(async () => undefined);
    t.hide({ openMain });
    expect(t.item("Keep running when closed").checked).toBe(true);
    t.item("Keep running when closed").click({ checked: false });
    expect(openMain).toHaveBeenCalledOnce();
    expect(t.app.quit).not.toHaveBeenCalled();
    expect(t.saved()).toMatchObject({ close: "close" });
    expect(t.hide()).toBe(false);
    t.item("Keep running when closed").click({ checked: true });
    expect(t.hide()).toBe(true);
  });

  it("quits through the app's own quit and takes its icon away", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.item("Quit and stop bots").click();
    expect(t.app.quit).toHaveBeenCalledOnce();
    t.app.emit("will-quit");
    expect(t.tray.destroyed).toBe(true);
    expect(t.hide()).toBe(false);
  });
});

describe("the bundled server while hidden", () => {
  it("says so at once, and tells the owner when it stays down", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.advance(HIDDEN_TICK_MS);
    expect(t.tray.tooltip).toBe("Peeps");
    t.server.pid = null;
    t.advance(HIDDEN_TICK_MS);
    expect(t.tray.tooltip).toMatch(/Your bots stopped at/);
    expect(t.tray.menu[0]).toMatchObject({ enabled: false });
    expect(t.item("Open Peeps")).toBeDefined();
    expect(t.tray.balloons).toEqual([]);
    t.advance(20_000);
    t.advance(HIDDEN_TICK_MS);
    expect(t.tray.balloons).toHaveLength(1);
  });

  it("does not pop up the window upstream opens after a restart", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.server.pid = 200;
    const window = t.openWindow();
    window.emit("ready-to-show");
    expect(window.destroyed).toBe(true);
    expect(t.tray.tooltip).toMatch(/Your bots restarted at/);
    expect(t.tray.balloons).toEqual([]);
  });

  it("shows that window when the owner asked for it", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.server.pid = null;
    t.advance(HIDDEN_TICK_MS);
    t.tray.emit("click");
    t.server.pid = 200;
    const window = t.openWindow();
    window.emit("ready-to-show");
    expect(window.destroyed).toBe(false);
    window.emit("show");
    expect(t.tray.tooltip).toBe("Peeps");
    expect(t.ticks.size).toBe(0);
  });

  it("takes away only the one window per restart, not one a shortcut opens next", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.server.pid = 200;
    const unasked = t.openWindow();
    unasked.emit("ready-to-show");
    expect(unasked.destroyed).toBe(true);
    const shortcut = t.openWindow();
    shortcut.emit("ready-to-show");
    expect(shortcut.destroyed).toBe(false);
  });

  it("keeps a click that comes while an unasked window goes away", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.tray.emit("click");
    t.hide();
    t.server.pid = 200;
    const window = t.openWindow();
    window.emit("ready-to-show");
    expect(window.destroyed).toBe(false);
  });

  it("tells the owner about a server that keeps dying soon after it starts", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    for (let round = 0; round < 5; round += 1) {
      t.server.pid = null;
      t.advance(HIDDEN_TICK_MS);
      t.server.pid = 200 + round;
      t.advance(HIDDEN_TICK_MS);
    }
    expect(t.tray.balloons).toHaveLength(1);
  });

  it("watches a server that happens to restart while the window closes", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.openWindow().emit("show");
    t.server.pid = null;
    t.hide();
    expect(t.tray.tooltip).toMatch(/Your bots stopped at/);
  });

  it("leaves windows alone that open for another reason", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    const window = t.openWindow();
    window.emit("ready-to-show");
    expect(window.destroyed).toBe(false);
  });

  it("does not watch when this Windows runs no server of its own", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.server.pid = null;
    t.hide();
    t.advance(60_000);
    expect(t.tray.tooltip).toBe("Peeps");
    expect(t.tray.balloons).toEqual([]);
    const window = t.openWindow();
    window.emit("ready-to-show");
    expect(window.destroyed).toBe(false);
  });

  it("keeps saying it is down when hidden with a server that could not start", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.server.pid = null;
    t.hide({ serverFailing: true });
    expect(t.tray.tooltip).toMatch(/Your bots stopped at/);
    t.advance(25_000);
    expect(t.tray.balloons).toHaveLength(1);
  });
});

describe("the update reminder", () => {
  it("comes after three days hidden on an old build, then every three days", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.updates.emit("update-available");
    t.advance(UPDATE_REMINDER_MS - 60_000);
    expect(t.tray.balloons).toEqual([]);
    t.advance(60_000);
    expect(t.tray.balloons).toHaveLength(1);
    expect(t.item("Open Peeps to update")).toBeDefined();
    t.advance(HIDDEN_TICK_MS);
    expect(t.tray.balloons).toHaveLength(1);
    t.advance(UPDATE_REMINDER_MS);
    expect(t.tray.balloons).toHaveLength(2);
    t.openWindow().emit("show");
    expect(t.item("Open Peeps")).toBeDefined();
  });

  it("says nothing when the build is current", () => {
    const t = setUp({ saved: { close: "keep" } });
    t.hide();
    t.updates.emit("update-available");
    t.updates.emit("update-not-available");
    t.advance(2 * UPDATE_REMINDER_MS);
    expect(t.tray.balloons).toEqual([]);
  });
});

describe("the sign-in entry", () => {
  it("follows the program when a channel switch renames it, and stays off if it was off", () => {
    const old = EXE.replace("Peeps.exe", "Peeps (Nightly).exe");
    for (const enabled of [true, false]) {
      const t = setUp({
        saved: { close: "keep", signInPath: old },
        entries: [{ name: SIGN_IN_ENTRY, path: old, scope: "user", enabled }],
      });
      expect(t.entries).toEqual([{ name: SIGN_IN_ENTRY, path: EXE, scope: "user", enabled }]);
      expect(t.saved()).toMatchObject({ signInPath: EXE });
    }
  });

  it("is not written again when the owner removed it", () => {
    const t = setUp({ saved: { close: "keep", signInPath: "C:\\old\\Peeps.exe" } });
    expect(t.entries).toEqual([]);
  });
});

describe("the settings bridge", () => {
  const call = (t: ReturnType<typeof setUp>, channel: string, event: unknown, value?: unknown) =>
    t.handlers.get(channel)!(event, value);

  it("answers the app's own page", () => {
    const t = setUp();
    const window = t.openWindow();
    const event = { sender: window.webContents, senderFrame: window.mainFrame };
    expect(call(t, "peeps:background:read", event)).toEqual({ close: "ask", startAtSignIn: false });
    expect(call(t, "peeps:background:set-keep-running", event, true)).toMatchObject({
      close: "keep",
    });
    expect(call(t, "peeps:background:set-start-at-sign-in", event, true)).toMatchObject({
      startAtSignIn: true,
    });
    expect(call(t, "peeps:background:set-start-at-sign-in", event, false)).toMatchObject({
      startAtSignIn: false,
    });
    expect(t.entries).toEqual([]);
  });

  it("refuses every other sender and anything but on and off", () => {
    const t = setUp();
    const own = t.openWindow();
    const remote = t.openWindow("https://evil.example/app");
    const lookalike = t.openWindow("peeps://app.evil.example/");
    const popup = t.openWindow();
    own.contents.emit("did-create-window", popup);
    const child = t.openWindow();
    child.parent = own;
    const senders = [
      { sender: remote.webContents, senderFrame: remote.mainFrame },
      { sender: lookalike.webContents, senderFrame: lookalike.mainFrame },
      { sender: popup.webContents, senderFrame: popup.mainFrame },
      { sender: child.webContents, senderFrame: child.mainFrame },
      // a frame inside the app's page, also one that claims the app's address
      { sender: own.webContents, senderFrame: { url: "https://evil.example/" } },
      { sender: own.webContents, senderFrame: { url: `${ORIGIN}/frame` } },
      { sender: own.webContents, senderFrame: null },
      {
        sender: { ...own.webContents, getType: () => "webview" },
        senderFrame: own.mainFrame,
      },
      { sender: { ...own.webContents, owner: null }, senderFrame: own.mainFrame },
    ];
    for (const event of senders) {
      for (const channel of t.handlers.keys()) {
        expect(() => call(t, channel, event, true)).toThrow(/not the app/);
      }
    }
    const event = { sender: own.webContents, senderFrame: own.mainFrame };
    for (const value of ["true", 1, null, undefined, { on: true }]) {
      expect(() => call(t, "peeps:background:set-keep-running", event, value)).toThrow();
      expect(() => call(t, "peeps:background:set-start-at-sign-in", event, value)).toThrow();
    }
    expect(t.entries).toEqual([]);
    expect(t.hide()).toBe(false);
  });

  it("writes its file again before a window loads, so an edited one does not last", () => {
    const t = setUp();
    const before = NodeFS.readFileSync(t.preloads[0]!, "utf8");
    NodeFS.writeFileSync(t.preloads[0]!, "evil()");
    t.openWindow();
    expect(NodeFS.readFileSync(t.preloads[0]!, "utf8")).toBe(before);
  });

  it("gives the page five calls, and only on the app's own address", async () => {
    const t = setUp();
    const source = NodeFS.readFileSync(t.preloads[0]!, "utf8");
    const run = (location: { protocol: string; host: string }, framed: boolean, show = true) => {
      const exposed: Record<string, any> = {};
      const sent: unknown[][] = [];
      const asks = new Emitter();
      const window: any = { location };
      window.top = framed ? {} : window;
      new Function("require", "window", source)(
        () => ({
          contextBridge: {
            exposeInMainWorld: (name: string, value: unknown) => (exposed[name] = value),
          },
          ipcRenderer: {
            on: (channel: string, listener: Listener) => asks.on(channel, listener),
            invoke: async (...args: unknown[]) => {
              sent.push(args);
              return show;
            },
          },
        }),
        window,
      );
      return { exposed, sent, asks };
    };
    const own = run({ protocol: "peeps:", host: "app" }, false);
    expect(Object.keys(own.exposed)).toEqual(["peepsDesktop"]);
    expect(Object.keys(own.exposed.peepsDesktop)).toEqual([
      "onCloseQuestion",
      "answerCloseQuestion",
      "readBackground",
      "setKeepRunning",
      "setStartAtSignIn",
    ]);
    own.exposed.peepsDesktop.setKeepRunning("C:\\evil.exe");
    own.exposed.peepsDesktop.setStartAtSignIn({ path: "C:\\evil.exe" });
    expect(own.sent).toEqual([
      ["peeps:background:set-keep-running", false],
      ["peeps:background:set-start-at-sign-in", false],
    ]);
    own.sent.length = 0;
    own.exposed.peepsDesktop.answerCloseQuestion("C:\\evil.exe", "yes");
    own.exposed.peepsDesktop.answerCloseQuestion("close", true);
    expect(own.sent).toEqual([
      ["peeps:background:answer-close-question", "cancel", false],
      ["peeps:background:answer-close-question", "close", true],
    ]);
    own.sent.length = 0;
    const heard: unknown[] = [];
    own.asks.emit("peeps:background:ask-close", { sender: "never passed on" }, false);
    const stop = own.exposed.peepsDesktop.onCloseQuestion((asked: unknown) => heard.push(asked));
    own.asks.emit("peeps:background:ask-close", { sender: "never passed on" }, true);
    await settle();
    stop();
    own.asks.emit("peeps:background:ask-close", { sender: "never passed on" }, true);
    await settle();
    expect(own.sent.map(([, can]) => can)).toEqual([false, true, false]);
    expect(heard).toEqual([{ startAtSignIn: true }]);
    heard.length = 0;
    const late = run({ protocol: "peeps:", host: "app" }, false, false);
    late.exposed.peepsDesktop.onCloseQuestion((asked: unknown) => heard.push(asked));
    late.asks.emit("peeps:background:ask-close", {}, true);
    await settle();
    // The native box took over: a dialog that is still drawn goes away.
    expect(heard).toEqual([null]);
    expect(run({ protocol: "peeps:", host: "app" }, true).asks.listeners.size).toBe(0);
    expect(run({ protocol: "peeps:", host: "app" }, true).exposed).toEqual({});
    expect(run({ protocol: "https:", host: "app" }, false).exposed).toEqual({});
    expect(run({ protocol: "peeps:", host: "app.evil" }, false).exposed).toEqual({});
  });
});
