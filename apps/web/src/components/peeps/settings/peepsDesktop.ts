/**
 * What the Peeps desktop app gives its own page (apps/desktop/src/peeps/settingsBridge.ts). Missing
 * in a browser, in Peeps Dev and everywhere but Windows.
 */
export interface PeepsBackgroundState {
  readonly close: "ask" | "keep" | "close";
  /** Null where Peeps does not offer to start at sign-in. */
  readonly startAtSignIn: boolean | null;
}

export interface PeepsDesktopBridge {
  /**
   * Called when the owner closes the window for the first time, and with null when the app asked in
   * its own box instead, so nothing may stay open here. One listener; returns a way out.
   */
  readonly onCloseQuestion: (
    listener: (asked: { readonly startAtSignIn: boolean | null } | null) => void,
  ) => () => void;
  readonly answerCloseQuestion: (
    answer: "keep" | "close" | "cancel",
    startAtSignIn: boolean,
  ) => Promise<void>;
  readonly readBackground: () => Promise<PeepsBackgroundState>;
  readonly setKeepRunning: (on: boolean) => Promise<PeepsBackgroundState>;
  readonly setStartAtSignIn: (on: boolean) => Promise<PeepsBackgroundState>;
}

declare global {
  interface Window {
    readonly peepsDesktop?: PeepsDesktopBridge;
  }
}
