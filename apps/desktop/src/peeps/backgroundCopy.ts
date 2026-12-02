import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

/** Everything the tray and the popup say. Resolved when shown, so a language switch applies. */
export const copy = {
  popupTitle: () => m(msg("Your bots keep working in the background")),
  popupText: () =>
    [
      m(
        msg(
          "Closing this window doesn't stop Peeps. Your bots stay on and keep doing their schedules and messages. You'll find Peeps next to the clock, maybe under the small ^ arrow.",
        ),
      ),
      m(
        msg(
          "Your computer must stay on and you signed in. Peeps does not wake a sleeping computer. You can change this later in Settings.",
        ),
      ),
    ].join("\n\n"),
  popupSignIn: () => m(msg("Start Peeps when I sign in to Windows")),
  popupKeep: () => m(msg("Keep running")),
  popupClose: () => m(msg("Close Peeps instead")),
  open: () => m(msg("Open Peeps")),
  openToUpdate: () => m(msg("Open Peeps to update")),
  keepRunning: () => m(msg("Keep running when closed")),
  quit: () => m(msg("Quit")),
  tooltip: () => "Peeps",
  serverStopped: (time: string) => m(msg`Your bots stopped at ${{ time }}`),
  serverRestarted: (time: string) => m(msg`Your bots restarted at ${{ time }}`),
  stoppedTitle: () => m(msg("Your bots stopped")),
  stoppedText: () => m(msg("Peeps could not start them again. Click to open Peeps.")),
  updateTitle: () => m(msg("An update is waiting")),
  updateText: () => m(msg("Open Peeps to update. Until then your bots run on the old version.")),
} as const;
