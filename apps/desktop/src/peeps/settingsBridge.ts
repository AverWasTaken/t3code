// @effect-diagnostics nodeBuiltinImport:off -- Writes the bridge file before any Effect runtime exists.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type * as Electron from "electron";

import type { CloseChoice } from "./closeChoice.ts";

/** What Settings shows. `startAtSignIn` is null where a sign-in entry is not offered. */
export interface BackgroundState {
  readonly close: CloseChoice;
  readonly startAtSignIn: boolean | null;
}

export const READ_CHANNEL = "peeps:background:read";
export const KEEP_RUNNING_CHANNEL = "peeps:background:set-keep-running";
export const SIGN_IN_CHANNEL = "peeps:background:set-start-at-sign-in";

/**
 * The page's side. Upstream's preload and its build stay untouched, so this is a second, sandboxed
 * preload. It gives the app's own page three calls that take at most one boolean, and gives any
 * other page nothing. The main process checks the sender again (`isAppPage`).
 */
const bridgeSource = (appOrigin: string): string => `"use strict";
const { contextBridge, ipcRenderer } = require("electron");
if (window.top === window && window.location.protocol + "//" + window.location.host === ${JSON.stringify(appOrigin)}) {
  contextBridge.exposeInMainWorld("peepsDesktop", {
    readBackground: () => ipcRenderer.invoke(${JSON.stringify(READ_CHANNEL)}),
    setKeepRunning: (on) => ipcRenderer.invoke(${JSON.stringify(KEEP_RUNNING_CHANNEL)}, on === true),
    setStartAtSignIn: (on) => ipcRenderer.invoke(${JSON.stringify(SIGN_IN_CHANNEL)}, on === true),
  });
}
`;

const originOf = (url: string): string | null => {
  if (!URL.canParse(url)) return null;
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
};

/** A window of the app's own (never one a page opened) that shows the app's own pages. */
export const isAppWindow = (
  window: Electron.BrowserWindow,
  appOrigin: string,
  openedByPage: WeakSet<Electron.BrowserWindow>,
): boolean =>
  !window.isDestroyed() &&
  !openedByPage.has(window) &&
  window.getParentWindow() === null &&
  originOf(window.webContents.getURL()) === appOrigin;

export function isAppPage(
  event: Pick<Electron.IpcMainInvokeEvent, "sender" | "senderFrame">,
  appOrigin: string,
  windowOf: (contents: Electron.WebContents) => Electron.BrowserWindow | null,
  openedByPage: WeakSet<Electron.BrowserWindow>,
): boolean {
  const { sender, senderFrame } = event;
  if (senderFrame === null || senderFrame !== sender.mainFrame) return false;
  if (sender.getType() !== "window" || originOf(senderFrame.url) !== appOrigin) return false;
  const window = windowOf(sender);
  return window !== null && isAppWindow(window, appOrigin, openedByPage);
}

/**
 * Electron reads the file on every page load, so it is written again before each window loads. It
 * lives in the user's own profile: whoever can change it can change the per-user install too.
 */
export function writeBridge(directory: string, appOrigin: string): string {
  NodeFS.mkdirSync(directory, { recursive: true });
  const filePath = NodePath.join(directory, "settings-bridge.js");
  NodeFS.writeFileSync(filePath, bridgeSource(appOrigin));
  return filePath;
}
