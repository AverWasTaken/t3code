// @effect-diagnostics nodeBuiltinImport:off -- The tests read the files the tray writes.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type * as Electron from "electron";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { HIDDEN_TICK_MS, startBackground, UPDATE_REMINDER_MS } from "./backgroundApp.ts";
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
        on: (event: string, listener: Listener) => this.contents.on(event, listener),
      };
    }
    isDestroyed = () => this.destroyed;
    isMinimized = () => false;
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
  const handlers = new Map<string, (event: any, value?: unknown) => unknown>();
  const answers: { response: number; checkboxChecked: boolean }[] = [];
  const dialogs: any[] = [];
  let clock = 1_800_000_000_000;
  const ticks = new Set<() => void>();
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
    },
    openWindow: (url = `${ORIGIN}/chat`) => {
      const window = new FakeWindow(url);
      windows.push(window);
      app.emit("browser-window-created", {}, window);
      return window;
    },
    item: (label: string) => tray.menu.find((entry: any) => entry.label === label),
    hide: (request: { serverFailing?: boolean; openMain?: () => Promise<unknown> } = {}) =>
      background.hide({
        stateDir: "state",
        serverFailing: request.serverFailing ?? false,
        openMain: request.openMain ?? (async () => undefined),
      }),
  };
}

const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

describe("closing the window the first time", () => {
  it("asks, keeps the window open meanwhile, and asks once", async () => {
    const t = setUp();
    const window = t.openWindow();
    window.close();
    window.close();
    expect(window.destroyed).toBe(false);
    expect(t.dialogs).toHaveLength(1);
    expect(t.dialogs[0]).toMatchObject({
      message: "Your bots keep working in the background",
      buttons: ["Keep running", "Close Peeps instead"],
      checkboxChecked: false,
    });
    await settle();
  });

  it("keeps running, remembers it and leaves the sign-in entry alone", async () => {
    const t = setUp();
    t.answers.push({ response: 0, checkboxChecked: false });
    const window = t.openWindow();
    window.close();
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
    t.openWindow().close();
    await settle();
    expect(t.app.quit).toHaveBeenCalledOnce();
    expect(t.saved()).toMatchObject({ close: "close" });
    expect(t.hide()).toBe(false);
  });

  it("writes the sign-in entry only when ticked", async () => {
    const t = setUp();
    t.answers.push({ response: 0, checkboxChecked: true });
    t.openWindow().close();
    await settle();
    expect(t.entries).toEqual([{ name: SIGN_IN_ENTRY, path: EXE, scope: "user", enabled: true }]);
    expect(t.saved()).toEqual({ close: "keep", signInPath: EXE });
  });

  it("changes nothing when dismissed with Esc or X", async () => {
    const t = setUp();
    t.answers.push({ response: 2, checkboxChecked: true });
    const window = t.openWindow();
    window.close();
    await settle();
    expect(window.destroyed).toBe(false);
    expect(t.entries).toEqual([]);
    expect(t.hide()).toBe(false);
    window.close();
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
    second.close();
    expect(t.dialogs).toHaveLength(1);
  });

  it("stays out of the way of a quit and of Windows signing out", () => {
    const signingOut = setUp();
    const open = signingOut.openWindow();
    open.emit("query-session-end", {});
    open.close();
    expect(open.destroyed).toBe(true);
    const quitting = setUp();
    quitting.app.emit("before-quit");
    quitting.openWindow().close();
    expect([...signingOut.dialogs, ...quitting.dialogs]).toEqual([]);
    expect(quitting.hide()).toBe(false);
  });

  it("offers no sign-in entry in Peeps Dev and never writes one", async () => {
    const t = setUp({ offerSignIn: false });
    t.answers.push({ response: 0, checkboxChecked: true });
    const window = t.openWindow();
    window.close();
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
    t.openWindow().close();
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
    t.app.emit("second-instance");
    t.item("Open Peeps").click();
    expect(openMain).toHaveBeenCalledTimes(3);
    expect(activated).toHaveBeenCalledTimes(3);
    const window = t.openWindow();
    window.emit("show");
    t.tray.emit("click");
    expect(openMain).toHaveBeenCalledTimes(3);
    expect(window.focused).toBe(1);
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
    t.item("Quit").click();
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

  it("gives the page three calls, and only on the app's own address", () => {
    const t = setUp();
    const source = NodeFS.readFileSync(t.preloads[0]!, "utf8");
    const run = (location: { protocol: string; host: string }, framed: boolean) => {
      const exposed: Record<string, any> = {};
      const sent: unknown[][] = [];
      const window: any = { location };
      window.top = framed ? {} : window;
      new Function("require", "window", source)(
        () => ({
          contextBridge: {
            exposeInMainWorld: (name: string, value: unknown) => (exposed[name] = value),
          },
          ipcRenderer: { invoke: (...args: unknown[]) => sent.push(args) },
        }),
        window,
      );
      return { exposed, sent };
    };
    const own = run({ protocol: "peeps:", host: "app" }, false);
    expect(Object.keys(own.exposed)).toEqual(["peepsDesktop"]);
    expect(Object.keys(own.exposed.peepsDesktop)).toEqual([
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
    expect(run({ protocol: "peeps:", host: "app" }, true).exposed).toEqual({});
    expect(run({ protocol: "https:", host: "app" }, false).exposed).toEqual({});
    expect(run({ protocol: "peeps:", host: "app.evil" }, false).exposed).toEqual({});
  });
});
