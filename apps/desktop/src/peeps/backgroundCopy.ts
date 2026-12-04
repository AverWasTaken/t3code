import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

/** Everything the tray and the popup say. Resolved when shown, so a language switch applies. */
export const copy = {
  popupTitle: () => m(msg("Keep your bots running after you close this window?")),
  popupText: () =>
    [
      m(
        msg(
          "If you keep them running, they go on with their schedules and messages. You'll find T3 Code next to the clock, maybe under the small ^ arrow.",
        ),
      ),
      m(
        msg(
          "The computer must stay on and you signed in. T3 Code does not wake a sleeping computer. You can change this later in Settings.",
        ),
      ),
    ].join("\n\n"),
  popupSignIn: () => m(msg("Start T3 Code when I sign in to Windows")),
  popupKeep: () => m(msg("Keep bots running")),
  popupClose: () => m(msg("Close and stop bots")),
  open: () => m(msg("Open T3 Code")),
  openToUpdate: () => m(msg("Open T3 Code to update")),
  keepRunning: () => m(msg("Keep running when closed")),
  quit: () => m(msg("Quit and stop bots")),
  tooltip: () => "T3 Code",
  serverStopped: (time: string) => m(msg`Your bots stopped at ${{ time }}`),
  serverRestarted: (time: string) => m(msg`Your bots restarted at ${{ time }}`),
  stoppedTitle: () => m(msg("Your bots stopped")),
  stoppedText: () => m(msg("T3 Code could not start them again. Click to open it.")),
  updateTitle: () => m(msg("An update is waiting")),
  updateText: () => m(msg("Open T3 Code to update. Until then your bots run on the old version.")),
} as const;
