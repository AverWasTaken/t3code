import { msg } from "gt-react";

/** Why the server did not count a chat or a turn as the bot's. Keys are its words. */
export const REFUSAL_WORDS = {
  unconfirmed: msg("you haven't said yet that this is your bot"),
  moved: msg("the bot's folder changed"),
  "thread-gone": msg("the chat is archived or deleted"),
  subagent: msg("this is a helper's chat, not the bot's own"),
  "not-started-by-you": msg("it's not one of the bot's own chats"),
  "from-another-machine": msg("the chat was started from another machine"),
  unreadable: msg("The app could not check the chat"),
} as const;

export const refusalWords = (why: string) =>
  why in REFUSAL_WORDS
    ? REFUSAL_WORDS[why as keyof typeof REFUSAL_WORDS]
    : msg("something else stopped it");

export const activityLine = (item: { readonly kind: string; readonly result: string }) => {
  switch (item.kind) {
    case "bot.noticed":
      return msg("Started keeping activity");
    case "bot.confirmed":
      return msg("You said this is your bot");
    case "bot.list":
      return msg("Looked up the other bots");
    case "bot.refused":
      return msg("Could not use bot tools");
    default:
      return msg("Something from another version of the app");
  }
};

export const ACTIVITY_COPY = {
  intro: (bot: string) =>
    msg`What ${{ bot }} does with bot tools, such as looking up your other bots. Everything else is in its chats.`,
  empty: msg("Nothing yet."),
  loading: msg("Loading…"),
  offline: msg("This machine is offline, so activity can't be shown."),
  offlineEmpty: msg("This machine is offline. Nothing was listed when it was last seen."),
  times: (count: number) => msg`${{ count }} times`,
  offlineOld: msg("This machine is offline. This is the last known activity."),
  older: msg(
    "This machine is running an older version that doesn't keep activity. Update it to see activity here.",
  ),
  notABot: msg("This machine doesn't count this folder as a bot, so it keeps no activity for it."),
  denied: msg("Your sign-in on this machine can't view activity."),
  newer: msg(
    "This activity was written by a newer version of the app. Update it on this machine to see it. Nothing was changed.",
  ),
  damaged: msg(
    "The bots data file on this machine can't be read. It was left as it is, and bots can't use bot tools until it's fixed.",
  ),
  failed: msg("Could not load activity."),
  tryAgain: msg("Try again"),
  more: msg("Show older"),
  openChat: (title: string) => msg`Open “${{ title }}”`,
  inMainChat: msg("Open main chat"),
  because: (why: string) => msg`Because ${{ why }}.`,
  advanced: msg("Advanced"),
  check: msg("Check this bot"),
  unconfirmed: msg(
    "The app isn't sure this is your bot, so bot tools don't work in any of its chats.",
  ),
  moved: msg(
    "This bot's folder is not the one the app first saw, so bot tools don't work in any of its chats.",
  ),
} as const;
