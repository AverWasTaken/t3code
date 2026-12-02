import { msg, type Msg } from "gt-react";
import type { RuntimeMode } from "@t3tools/contracts";

export const PRESET_IDS = ["careful", "normal", "trusted"] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export const PRESET_MODE: Record<PresetId, RuntimeMode> = {
  careful: "approval-required",
  normal: "auto",
  trusted: "full-access",
};

export const PRESET_COPY: Record<
  PresetId,
  { readonly name: Msg | string; readonly words: Msg | string }
> = {
  careful: {
    name: msg({ context: "a bot's permissions" })`Careful`,
    words: msg("Asks you before it changes files or runs most commands."),
  },
  normal: {
    name: msg({ context: "a bot's permissions" })`Normal`,
    words: msg("Decides what is safe by itself, and asks when it isn't sure."),
  },
  trusted: {
    name: msg({ context: "a bot's permissions" })`Trusted`,
    words: msg("Does everything without asking."),
  },
};

const RANK: readonly string[] = ["approval-required", "auto-accept-edits", "auto", "full-access"];
export const isModeAbove = (mode: string, highest: string) => {
  const at = RANK.indexOf(mode);
  return (at === -1 ? RANK.length : at) > RANK.indexOf(highest);
};

export const PERMISSION_COPY = {
  heading: msg("Permissions"),
  intro: msg(
    "What this bot may do when you aren't the one who asked. What you type yourself is never limited.",
  ),
  notSet: msg("Not set yet. It works as it did before."),
  custom: msg("Your own settings, see Advanced."),
  choose: (preset: string) => msg`Set to ${{ preset }}…`,
  // The question a new preset asks.
  askTitle: (preset: string) => msg`Set to ${{ preset }}?`,
  askIntro: msg("From now on, runs you didn't start yourself stay within this."),
  chat: (mode: string) => msg`Change its main chat too (now ${{ mode }})`,
  chatLeft: (mode: string) =>
    msg`If you leave it, the chat stays at ${{ mode }} for you, and schedules that run in it are stopped.`,
  chatBusy: msg(
    "The bot is working in its main chat. Wait until it is done, or leave the chat as it is.",
  ),
  schedules: (count: number) => msg`Change its schedules too (${{ count }})`,
  schedulesLeft: msg("If you leave them, their runs are stopped."),
  trustedWarning: msg(
    "It can change and delete files and run any command without asking you. That also goes for its schedules and for messages from other chats.",
  ),
  chatStays: (mode: string) =>
    msg`Its main chat stays at ${{ mode }}. You can change that in the chat.`,
  asksAlone: msg(
    "Runs you aren't there for wait for your answer. A note on this page tells you when one is waiting.",
  ),
  noAuto: msg("This model can't decide by itself, so Normal asks you, like Careful."),
  confirm: (preset: string) => msg`Set to ${{ preset }}`,
  saving: msg("Saving…"),
  cancel: msg("Cancel"),
  partly: msg(
    "The permissions are set, but the chat or a schedule could not be changed. Try again.",
  ),
  changed: msg("It was changed somewhere else. Look again."),
  denied: msg("Your sign-in on this machine can't change this."),
  failed: msg("That didn't work. Try again."),
  advanced: msg("Advanced"),
  asText: msg("Edit as text"),
  textHint: msg(
    "Kept by Peeps on the bot's machine, not in the bot's folder, so the bot can't edit it. messages: whom it may write to, used once bots can write to each other (ask = ask you the first time, then remember). schedules: confirmed switches off every schedule you haven't confirmed.",
  ),
  helpers: msg("Claude's own helpers, and those of other models, count as part of the bot."),
  save: msg("Save these rules"),
  saved: msg("Saved"),
  badLine: (line: number, name: string) => msg`Line ${{ line }}: “${{ name }}” isn't right.`,
  missing: (name: string) => msg`“${{ name }}” is missing.`,
  turns: (today: number, limit: number) =>
    msg`${{ today }} of ${{ limit }} runs in the last 24 hours that you didn't start`,
  turnsHint: msg("Over that, the bot is paused until you press Resume."),
  from: {
    schedule: msg("Schedules"),
    chat: msg("Other chats"),
    itself: msg("Its own messages to itself"),
    background: msg("Background work"),
    helper: msg("Helpers"),
    other: msg("Other"),
  } as Record<string, Msg | string>,
  pause: msg("Pause this bot"),
  pauseHint: msg(
    "Switches its schedules off and stops what it started by itself. It still answers you. Resume puts everything back.",
  ),
  older: msg(
    "This machine is running an older version that has no permissions for bots. Update it to use them.",
  ),
  offline: msg("This machine is offline, so permissions can't be shown."),
  unreadable: msg(
    "Peeps' data on this machine can't be read, so permissions and limits don't work right now.",
  ),
  loading: msg("Loading…"),

  pausedLimit: (count: number) =>
    msg`Paused: it had ${{ count }} runs in 24 hours that you didn't start.`,
  pausedOwner: msg("Paused by you."),
  pausedAll: msg("Paused with all your bots."),
  resuming: msg("Resuming…"),
  stillAnswers: msg("It still answers you."),
  most: (name: string, count: number) => msg`Most came from “${{ name }}” (${{ count }}).`,
  resume: msg("Resume"),
  resumeNamed: (title: string) => msg`Resume “${{ title }}”`,
  elsewhere: msg("Paused, and no longer in your bots folder"),
  off: (count: number) =>
    count === 1
      ? msg("1 schedule is off while it is paused")
      : msg`${{ count }} schedules are off while it is paused`,
  stillOff: msg("Still off after Resume"),
  missed: msg("Came due while it was paused."),
  newOne: msg(
    "Made or switched on while it was paused. Resume leaves it off unless you confirmed it.",
  ),
  keepOff: msg("Keep off after Resume"),
  keepOffNamed: (title: string) => msg`Keep “${{ title }}” off after Resume`,
  staysOff: msg("Stays off after Resume."),
  undo: msg("Undo"),
  undoNamed: (title: string) => msg`Undo: “${{ title }}” stays off`,
  leaveOff: msg("Leave off"),
  leaveOffNamed: (title: string) => msg`Leave “${{ title }}” off`,
  runNowNamed: (title: string) => msg`Run “${{ title }}” now`,
  switchOnNamed: (title: string) => msg`Switch “${{ title }}” on`,
  runNow: msg("Run it now"),
  switchOn: msg("Switch on"),
  paused: msg({ context: "a bot's state" })`Paused`,
  pauseAll: msg("Pause all bots"),
  resumeAll: msg("Resume all bots"),
  allFailed: (machines: string) => msg`Could not reach ${{ machines }}.`,
} as const;
