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
  readonly readBackground: () => Promise<PeepsBackgroundState>;
  readonly setKeepRunning: (on: boolean) => Promise<PeepsBackgroundState>;
  readonly setStartAtSignIn: (on: boolean) => Promise<PeepsBackgroundState>;
}

declare global {
  interface Window {
    readonly peepsDesktop?: PeepsDesktopBridge;
  }
}
