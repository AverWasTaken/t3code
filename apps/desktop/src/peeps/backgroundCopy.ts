import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

/** Everything the tray and the popup say. Resolved when shown, so a language switch applies. */
export const copy = {
  popupTitle: () => m(msg("Keep your bots running after you close this window?")),
  popupText: () =>
    [
      m(
        msg(
          "If you keep them running, they go on with their schedules and messages. You'll find Peeps next to the clock, maybe under the small ^ arrow.",
        ),
      ),
      m(
        msg(
          "The computer must stay on and you signed in. Peeps does not wake a sleeping computer. You can change this later in Settings.",
        ),
      ),
    ].join("\n\n"),
  popupSignIn: () => m(msg("Start Peeps when I sign in to Windows")),
  popupKeep: () => m(msg("Keep bots running")),
  popupClose: () => m(msg("Close and stop bots")),
  open: () => m(msg("Open Peeps")),
  openToUpdate: () => m(msg("Open Peeps to update")),
  keepRunning: () => m(msg("Keep running when closed")),
  pauseAll: () => m(msg("Pause all bots on this PC")),
  resumeAll: () => m(msg("Resume all bots on this PC")),
  allFailedTitle: () => m(msg("That didn't work")),
  allFailedText: () => m(msg("Open Peeps and try again on the Bots page.")),
  quit: () => m(msg("Quit and stop bots")),
  tooltip: () => "Peeps",
  serverStopped: (time: string) => m(msg`Your bots stopped at ${{ time }}`),
  serverRestarted: (time: string) => m(msg`Your bots restarted at ${{ time }}`),
  stoppedTitle: () => m(msg("Your bots stopped")),
  stoppedText: () => m(msg("Peeps could not start them again. Click to open Peeps.")),
  updateTitle: () => m(msg("An update is waiting")),
  updateText: () => m(msg("Open Peeps to update. Until then your bots run on the old version.")),
} as const;
