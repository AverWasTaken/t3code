import type * as Electron from "electron";

/** The Windows sign-in entry. The uninstaller clears this name (peeps/brand/brand.ts), so keep it. */
export const SIGN_IN_ENTRY = "io.github.averwastaken.peeps";

export type LoginItemApp = Pick<Electron.App, "getLoginItemSettings" | "setLoginItemSettings">;

const ownEntry = (app: LoginItemApp, path: string) =>
  app
    .getLoginItemSettings({ path })
    .launchItems.find((item) => item.name === SIGN_IN_ENTRY && item.scope === "user");

/** False too when the owner switched the entry off in Task Manager or Windows Settings. */
export const startsAtSignIn = (app: LoginItemApp, path: string): boolean =>
  ownEntry(app, path)?.enabled === true;

export function setStartAtSignIn(app: LoginItemApp, path: string, on: boolean): void {
  app.setLoginItemSettings({ openAtLogin: on, name: SIGN_IN_ENTRY, path, enabled: on });
}

/**
 * The program's file name differs between the nightly and the stable app, so switching channels
 * leaves the entry pointing at nothing. Points it at this app and keeps it off if it was off.
 */
export function moveSignInEntry(app: LoginItemApp, from: string, to: string): void {
  const old = ownEntry(app, from);
  if (old === undefined) return;
  app.setLoginItemSettings({
    openAtLogin: true,
    name: SIGN_IN_ENTRY,
    path: to,
    enabled: old.enabled,
  });
}
