// A small clock for work the thread is waiting on, in ThoughtLine's family: lucide's weight, the
// line's ink, and hands that turn only while on screen. Reduced motion leaves it a still clock.
import "./thought-line.css";

import type { CSSProperties } from "react";

import { observeVisibleAnimation } from "~/lib/visibleAnimation";

const hand = (seconds: number): CSSProperties => ({
  transformBox: "view-box",
  transformOrigin: "12px 12px",
  animation: `thought-line-clock-turn ${seconds}s linear infinite`,
  animationPlayState: "var(--visible-animation-state, paused)",
});

export function WaitingClock() {
  return (
    <svg
      ref={observeVisibleAnimation}
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      data-slot="waiting-clock"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="12" x2="12" y2="5.5" style={hand(6)} />
      <line x1="12" y1="12" x2="15.5" y2="14" style={hand(72)} />
    </svg>
  );
}
