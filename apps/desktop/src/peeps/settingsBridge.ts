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
/** Sent to the page; everything else here is a call the page makes. */
export const ASK_CHANNEL = "peeps:background:ask-close";
export const SHOW_CHANNEL = "peeps:background:can-show-close-question";
export const ANSWER_CHANNEL = "peeps:background:answer-close-question";

export type CloseAnswer = "keep" | "close" | "cancel";

export const isCloseAnswer = (value: unknown): value is CloseAnswer =>
  value === "keep" || value === "close" || value === "cancel";

/**
 * The page's side. Upstream's preload and its build stay untouched, so this is a second, sandboxed
 * preload. It gives the app's own page five calls that carry on/off and one of three fixed answers,
 * and gives any other page nothing. The main process checks the sender again (`isAppPage`).
 */
const bridgeSource = (appOrigin: string): string => `"use strict";
const { contextBridge, ipcRenderer } = require("electron");
let question = null;
if (window.top === window && window.location.protocol + "//" + window.location.host === ${JSON.stringify(appOrigin)}) {
  ipcRenderer.on(${JSON.stringify(ASK_CHANNEL)}, async (_event, startAtSignIn) => {
    const listener = question;
    const show = await ipcRenderer.invoke(${JSON.stringify(SHOW_CHANNEL)}, listener !== null);
    if (listener !== null) listener(show === true ? { startAtSignIn } : null);
  });
  contextBridge.exposeInMainWorld("peepsDesktop", {
    onCloseQuestion: (listener) => {
      if (typeof listener !== "function") return () => {};
      question = listener;
      return () => {
        if (question === listener) question = null;
      };
    },
    answerCloseQuestion: (answer, startAtSignIn) =>
      ipcRenderer.invoke(
        ${JSON.stringify(ANSWER_CHANNEL)},
        answer === "keep" || answer === "close" ? answer : "cancel",
        startAtSignIn === true,
      ),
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
