import { msg, type Msg } from "gt-react";

import type { FaceMood } from "../faces/faceSpec";

/** The line under a bot's name. `{title}` is the thread the mood comes from. */
export const BOT_MOOD_COPY = {
  needsYou: (title: string) => msg`Needs you: ${{ title }}`,
  stuck: (title: string) => msg`Stuck: ${{ title }}`,
  working: (title: string) => msg`Working: ${{ title }}`,
  thinking: (title: string) => msg`Thinking: ${{ title }}`,
  done: (title: string) => msg`Done: ${{ title }}`,
} satisfies Record<Exclude<FaceMood, "offline" | "idle">, (title: string) => string | Msg>;

export const BOT_OFFLINE = msg("Offline");
export const BOT_READY = msg("Ready");

export const BOT_MOOD_WORD = {
  needsYou: msg({ context: "bot status" })`Needs you`,
  stuck: msg({ context: "bot status" })`Stuck`,
  working: msg({ context: "bot status" })`Working`,
  thinking: msg({ context: "bot status" })`Thinking`,
  done: msg({ context: "bot status" })`Done`,
  offline: msg({ context: "bot status" })`Offline`,
  idle: msg({ context: "bot status" })`Ready`,
} satisfies Record<FaceMood, string | Msg>;

export const BOTS_SECTION_COPY = {
  heading: msg({ context: "sidebar section of named AI helpers" })`Bots`,
  openAll: msg("View all bots"),
  newBot: msg("New bot"),
  firstBot: msg("Make your first bot"),
  showAll: (count: number) => msg`Show all ${{ count }}`,
  showFewer: msg("Show fewer"),
  onMachine: (machine: string) => msg`On ${{ machine }}`,
} as const;
