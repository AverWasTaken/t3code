import { msg } from "gt-react";

import type { FaceMood } from "../faces/faceSpec";

/** The line under a bot's name. `{title}` is the thread the mood comes from. */
export const BOT_MOOD_COPY = {
  needsYou: msg("Needs you: {title}"),
  stuck: msg("Stuck: {title}"),
  working: msg("Working: {title}"),
  thinking: msg("Thinking: {title}"),
  done: msg("Done: {title}"),
  offline: msg("Offline"),
  idle: msg("Ready"),
} satisfies Record<FaceMood, string>;

export const BOT_MOOD_WORD = {
  needsYou: msg("Needs you", { $context: "bot status" }),
  stuck: msg("Stuck", { $context: "bot status" }),
  working: msg("Working", { $context: "bot status" }),
  thinking: msg("Thinking", { $context: "bot status" }),
  done: msg("Done", { $context: "bot status" }),
  offline: msg("Offline", { $context: "bot status" }),
  idle: msg("Ready", { $context: "bot status" }),
} satisfies Record<FaceMood, string>;

export const BOTS_SECTION_COPY = {
  heading: msg("Bots", { $context: "sidebar section of named AI helpers" }),
  openAll: msg("View all bots"),
  newBot: msg("New bot"),
  firstBot: msg("Make your first bot"),
  showAll: msg("Show all {count}"),
  showFewer: msg("Show fewer"),
  onMachine: msg("On {machine}"),
} as const;
