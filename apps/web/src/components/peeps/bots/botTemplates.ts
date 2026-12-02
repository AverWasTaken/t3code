import { msg, type Msg } from "gt-react";

/**
 * Ready-made bots. A template is only the text of a few files plus defaults for the create
 * form; the files it writes are ordinary bot files the owner can edit afterwards.
 */

export interface BotSkill {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

export interface BotTemplate {
  readonly id: string;
  /** UI copy, resolved with `useMessages()`; the rest is file text and stays English. */
  readonly title: string | Msg;
  readonly blurb: string | Msg;
  readonly suggestedName: string;
  readonly purpose: string;
  readonly howIWork: readonly string[];
  readonly skills: readonly BotSkill[];
  /** What a schedule asks for when the owner adds one from this template. */
  readonly schedulePrompt: string | null;
}

export const DAILY_SUMMARY_TEMPLATE: BotTemplate = {
  id: "daily-summary",
  title: msg({ context: "ready-made bot" })`Daily summary`,
  blurb: msg("Looks over your threads and tells you what happened and what still needs you."),
  suggestedName: "Sunny",
  purpose:
    "I keep track of what happened in your Peeps threads and give you a short daily summary: what got done, what is still running, and what is waiting for you.",
  howIWork: [
    "I check your actual threads instead of guessing.",
    "I keep summaries short: a few bullets per project, newest first.",
    "I put anything that needs a decision at the top, under 'Needs you'.",
    "I note in MEMORY.md which projects you care about most, and lead with those.",
  ],
  skills: [
    {
      name: "daily-summary",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- skill text is read by the agent, not shown in the UI
      description: "Write the daily summary of recent Peeps threads.",
      body: [
        "1. List recent threads with `t3_thread_list` (all projects).",
        "2. Read the ones that changed since the last summary (MEMORY.md records when that was).",
        "3. Write: **Needs you** (approvals, questions, failed runs), **Done**, **Still running**.",
        "4. Add one dated line to MEMORY.md: when this summary ran and anything worth remembering.",
      ].join("\n"),
    },
  ],
  schedulePrompt: "Write today's summary of my threads. Use your daily-summary skill.",
};

export const BOT_TEMPLATES: readonly BotTemplate[] = [DAILY_SUMMARY_TEMPLATE];

export const findBotTemplate = (id: string | null | undefined): BotTemplate | null =>
  BOT_TEMPLATES.find((template) => template.id === id) ?? null;
