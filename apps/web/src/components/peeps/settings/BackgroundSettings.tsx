import { msg, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Switch } from "~/components/ui/switch";

import type { PeepsBackgroundState, PeepsDesktopBridge } from "./peepsDesktop";

const COPY = {
  section: msg("Bots in the background"),
  keep: msg("Keep running when I close the window"),
  keepAsk: msg("Peeps asks the first time you close the window."),
  keepOn: msg(
    "Your bots keep doing their schedules and messages. You'll find Peeps next to the clock. Your computer must stay on and you signed in.",
  ),
  keepOff: msg("Closing the window closes Peeps and stops your bots."),
  signIn: msg("Start Peeps when I sign in to Windows"),
  signInHint: msg("Opens the Peeps window after you sign in."),
  failed: msg("Couldn't change this setting."),
} as const;

/** The same choices as in the tray and in the question Peeps asks on the first close. */
export function BackgroundSettings({ bridge }: { readonly bridge: PeepsDesktopBridge }) {
  const m = useMessages();
  const [state, setState] = useState<PeepsBackgroundState | null>(null);
  const [failed, setFailed] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tray and Windows change these outside the page
  useEffect(() => {
    const read = () =>
      void bridge.readBackground().then(setState, () => {
        // Without an answer the rows stay hidden or as they were.
      });
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [bridge]);

  if (state === null) return null;

  const change = (request: Promise<PeepsBackgroundState>) =>
    void request.then(
      (next) => {
        setState(next);
        setFailed(false);
      },
      () => setFailed(true),
    );

  return (
    <SettingsSection id="peeps-background" title={m(COPY.section)}>
      <SettingsRow
        title={m(COPY.keep)}
        description={m(
          state.close === "ask"
            ? COPY.keepAsk
            : state.close === "keep"
              ? COPY.keepOn
              : COPY.keepOff,
        )}
        status={failed ? <span role="alert">{m(COPY.failed)}</span> : undefined}
        control={
          <Switch
            checked={state.close === "keep"}
            onCheckedChange={(on) => change(bridge.setKeepRunning(on))}
            aria-label={m(COPY.keep)}
          />
        }
      />
      {state.startAtSignIn === null ? null : (
        <SettingsRow
          title={m(COPY.signIn)}
          description={m(COPY.signInHint)}
          control={
            <Switch
              checked={state.startAtSignIn}
              onCheckedChange={(on) => change(bridge.setStartAtSignIn(on))}
              aria-label={m(COPY.signIn)}
            />
          }
        />
      )}
    </SettingsSection>
  );
}
