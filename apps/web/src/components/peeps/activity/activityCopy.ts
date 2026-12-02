import { msg } from "gt-react";

/** Why the server did not count a chat or a turn as the bot's. Keys are its words. */
export const REFUSAL_WORDS = {
  moved: msg("the bot's folder changed"),
  "thread-gone": msg("the chat is archived"),
  subagent: msg("a helper asked, not the bot itself"),
  "not-started-by-you": msg("an agent started that chat, not you"),
  "from-another-machine": msg("another machine started that chat"),
  "shared-with-guests": msg("the chat is shared with guests"),
  "schedule-not-trusted": msg("a schedule you have not confirmed started it"),
  "no-running-turn": msg("the bot was not working at that moment"),
  "another-agent-wrote": msg("another agent wrote into the chat"),
  "queue-edited-by-agent": msg("another agent edited a waiting message"),
  "answered-by-agent": msg("another agent answered a question"),
  "merged-by-agent": msg("another agent merged a chat into this one"),
  "pull-request-watch": msg("a pull request update started it"),
  "continues-other-work": msg("it went on with work you may not have started"),
  unreadable: msg("Peeps could not check the chat"),
} as const;

export const refusalWords = (why: string) =>
  why in REFUSAL_WORDS ? REFUSAL_WORDS[why as keyof typeof REFUSAL_WORDS] : msg("another reason");

export const activityLine = (item: { readonly kind: string; readonly result: string }) => {
  switch (item.kind) {
    case "bot.noticed":
      return msg("This log started");
    case "bot.list":
      return msg("Looked up the other bots");
    case "bot.refused":
      return msg("Could not use bot tools");
    default:
      return msg("Something a newer Peeps wrote down");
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
    "This machine runs an older Peeps, or T3 Code, which keeps no activity. Update it to see activity here.",
  ),
  notABot: msg("This machine doesn't count this folder as a bot, so it keeps no activity for it."),
  denied: msg("Your sign-in on this machine may not read activity."),
  newer: msg(
    "The activity was written by a newer Peeps. Update Peeps on this machine to see it. Nothing was changed.",
  ),
  damaged: msg(
    "Peeps' data file on this machine can't be read. Peeps left it as it is. Bots can't use their bot tools until it is fixed.",
  ),
  failed: msg("Could not load activity."),
  tryAgain: msg("Try again"),
  more: msg("Show older"),
  openChat: (title: string) => msg`Open “${{ title }}”`,
  because: (why: string) => msg`Because ${{ why }}.`,
  advanced: msg("Advanced"),
  chats: msg("Chats that count as this bot"),
  chatsHint: msg(
    "Bot tools work only in these, and only while nobody else writes into them. Checked by the machine each time.",
  ),
  counts: msg("Counts"),
  countsNot: (why: string) => msg`Doesn't count: ${{ why }}`,
  noChats: msg("No chats yet."),
  moved: msg("This bot's folder is not the one Peeps first saw, so none of its chats count."),
} as const;
