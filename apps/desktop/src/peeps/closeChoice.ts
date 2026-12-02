// @effect-diagnostics nodeBuiltinImport:off -- A tiny settings file read before any Effect runtime exists.
import * as NodeFS from "node:fs";

/** What closing the window does. `ask` until the owner has answered once. */
export type CloseChoice = "ask" | "keep" | "close";

export interface BackgroundSettings {
  readonly close: CloseChoice;
  /** The app path the sign-in entry was written for, while the owner wants one. */
  readonly signInPath: string | null;
}

const DEFAULTS: BackgroundSettings = { close: "ask", signInPath: null };

/** A missing or broken file means the owner has not chosen yet. */
export function readBackgroundSettings(path: string): BackgroundSettings {
  try {
    const raw: unknown = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    if (typeof raw !== "object" || raw === null) return DEFAULTS;
    const { close, signInPath } = raw as Record<string, unknown>;
    return {
      close: close === "keep" || close === "close" ? close : "ask",
      signInPath: typeof signInPath === "string" ? signInPath : null,
    };
  } catch {
    return DEFAULTS;
  }
}

export function writeBackgroundSettings(path: string, settings: BackgroundSettings): void {
  const temporary = `${path}.tmp`;
  NodeFS.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`);
  NodeFS.renameSync(temporary, path);
}
