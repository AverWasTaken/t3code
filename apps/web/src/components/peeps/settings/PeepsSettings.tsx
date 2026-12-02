import { BackgroundSettings } from "./BackgroundSettings";

/** Peeps' own part of Settings > General: one hook upstream, every Peeps section in here. */
export function PeepsSettings() {
  const bridge = window.peepsDesktop;
  return bridge === undefined ? null : <BackgroundSettings bridge={bridge} />;
}
