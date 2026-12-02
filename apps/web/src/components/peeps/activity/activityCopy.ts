import { msg } from "gt-react";

/** Why the server did not count a chat or a turn as the bot's. Keys are its words. */
export const REFUSAL_WORDS = {
  moved: msg("the bot's folder changed"),
  "thread-gone": msg("the chat is archived or deleted"),
  subagent: msg("it's a helper's chat, not the bot's own"),
  "not-started-by-you": msg("you didn't start the chat"),
  "from-another-machine": msg("another machine started the chat"),
  "shared-with-guests": msg("the chat is shared with guests"),
  "schedule-not-trusted": msg("it was started by a schedule you haven't confirmed"),
  "no-running-turn": msg("the bot was not working at that moment"),
  "another-agent-wrote": msg("another chat wrote into it"),
  "queue-edited-by-agent": msg("another chat edited a waiting message"),
  "answered-by-agent": msg("another chat answered a question"),
  "merged-by-agent": msg("another chat was merged into it, not by you"),
  "pull-request-watch": msg("a pull request update started it"),
  "continues-other-work": msg("it continued work you may not have started"),
  unreadable: msg("Peeps could not check the chat"),
} as const;

export const refusalWords = (why: string) =>
  why in REFUSAL_WORDS
    ? REFUSAL_WORDS[why as keyof typeof REFUSAL_WORDS]
    : msg("something else stopped it");

export const activityLine = (item: { readonly kind: string; readonly result: string }) => {
  switch (item.kind) {
    case "bot.noticed":
      return msg("Started keeping activity");
    case "bot.list":
      return msg("Looked up the other bots");
    case "bot.refused":
      return msg("Could not use bot tools");
    default:
      return msg("Something from a newer version of Peeps");
  }
};

export const ACTIVITY_COPY = {
  intro: (bot: string) =>
    msg`What ${{ bot }} does with Peeps' own tools. What it does in a chat is in that chat.`,
  empty: msg("Nothing yet."),
  loading: msg("Loading…"),
  offline: msg("This machine is offline, so activity can't be shown."),
  offlineOld: msg("This machine is offline. This is the last known activity."),
  older: msg(
    "This machine is running an older version that doesn't keep activity. Update it to see activity here.",
  ),
  notABot: msg("This machine doesn't count this folder as a bot, so it keeps no activity for it."),
  denied: msg("Your sign-in on this machine can't view activity."),
  newer: msg(
    "This activity was written by a newer version of Peeps. Update Peeps on this machine to see it. Nothing was changed.",
  ),
  damaged: msg(
    "Peeps' data file on this machine can't be read. Peeps left it as it is, and bots can't use bot tools until it's fixed.",
  ),
  failed: msg("Could not load activity."),
  tryAgain: msg("Try again"),
  more: msg("Show older"),
  openChat: (title: string) => msg`Open “${{ title }}”`,
  inMainChat: msg("In the main chat"),
  mainChat: msg({ context: "the bot's own chat thread" })`Main chat`,
  because: (why: string) => msg`Because ${{ why }}.`,
  advanced: msg("Advanced"),
  chats: msg("Which chats count as this bot"),
  chatsHint: msg(
    "Bot tools only work in chats that count, and only while nobody else writes into them. Checked by the machine each time.",
  ),
  counts: msg("Counts"),
  countsNot: (why: string) => msg`Doesn't count: ${{ why }}`,
  noChats: msg("No chats yet."),
  moved: msg("This bot's folder is not the one Peeps first saw, so none of its chats count."),
} as const;
