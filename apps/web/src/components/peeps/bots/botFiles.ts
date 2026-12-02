import { BOT_FILE_NAME, serializeBotFile, type BotFile } from "./botFile";
import type { BotSkill, BotTemplate } from "./botTemplates";

export interface BotFolderFile {
  readonly relativePath: string;
  readonly contents: string;
}

export const SOUL_FILE_NAME = "SOUL.md";
const MEMORY_FILE_NAME = "MEMORY.md";
const AGENTS_FILE_NAME = "AGENTS.md";
const CLAUDE_FILE_NAME = "CLAUDE.md";

const DEFAULT_HOW_I_WORK = [
  "I check my memory before I start, so I don't ask the same thing twice.",
  "I say what I did and what I'm unsure about in a few plain sentences.",
];

const NEVER = [
  "Write secrets, tokens or passwords into any file, including memory.",
  "Delete or overwrite work outside the task without asking first.",
];

const bullets = (lines: readonly string[]) => lines.map((line) => `- ${line}`).join("\n");

export function soulMarkdown(input: {
  readonly name: string;
  readonly purpose: string;
  readonly howIWork?: readonly string[];
}): string {
  const howIWork = input.howIWork?.length ? input.howIWork : DEFAULT_HOW_I_WORK;
  return [
    `# ${input.name}`,
    "",
    input.purpose.trim(),
    "",
    "## How I work",
    "",
    bullets(howIWork),
    "",
    "## Never",
    "",
    bullets(NEVER),
    "",
  ].join("\n");
}

/** Standing instructions. Codex reads only this file, so it points at the soul and memory. */
function agentsMarkdown(name: string): string {
  return `# Standing instructions

You are ${name}, a Peeps bot. This folder is your home: it holds who you are and what you remember.

## At the start of every task

Read \`${SOUL_FILE_NAME}\` (who you are and what you are for) and \`${MEMORY_FILE_NAME}\` (what you remember). Read them again even if you think you know them: the owner may have edited them, and your session may have started before the change.

## Memory

- \`${MEMORY_FILE_NAME}\` holds short dated lines, newest last: \`- YYYY-MM-DD: <fact>\`.
- Add a line when you learn something worth keeping: a preference, a decision, a fact about the owner's projects, when a recurring job last ran.
- Keep it under about 100 lines. Put longer notes in \`memory/<topic>.md\` and add a one-line pointer to it.
- Never write secrets, tokens or passwords into memory.

## Peeps tools

You run inside Peeps and have its \`t3-code\` tools. You can list, read, create and message other threads (\`t3_thread_list\`, \`t3_thread_read\`, \`create_threads\`, \`t3_thread_send\`, \`t3_thread_launch\`) and schedule tasks. When a job belongs to a code project, start or message a thread in that project instead of working on it from here.

## Reminders

When the owner asks to be reminded ("remind me Friday at 9"), do it in two steps, in this order:

1. Write one line to the owner that says what you understood: the weekday, the date, the time and the time zone. Example: "I understood: Friday, 4 December 2026, 9:00 in America/Los_Angeles." If the day or time is unclear, ask and stop here.
2. Then call \`schedule_task\`: type \`once\` for one time, \`fixed_time\` or \`interval\` for repeating ones, bound to this chat.

The owner sees and cancels everything you schedule on your page in Peeps.

## Scheduled runs

A message from one of your schedules starts a fresh thread in this folder. Do the job, write what is worth keeping to \`${MEMORY_FILE_NAME}\`, and finish with a short summary of what you did.

## Files

- \`${BOT_FILE_NAME}\` belongs to the Peeps app. Do not edit it.
- Skills live in \`.claude/skills/\` and \`.agents/skills/\`.
`;
}

/** Claude reads CLAUDE.md and its imports when a session starts. */
const claudeMarkdown = () =>
  [`@${AGENTS_FILE_NAME}`, `@${SOUL_FILE_NAME}`, `@${MEMORY_FILE_NAME}`, ""].join("\n");

function memoryMarkdown(createdOn: string, purpose: string): string {
  const firstLine = purpose.trim().split("\n")[0] ?? "";
  return `# Memory\n\n- ${createdOn}: I was created. What I am for: ${firstLine}\n`;
}

const skillMarkdown = (skill: BotSkill) =>
  `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${skill.body}\n`;

/** Every file a new bot starts with, `bot.json` last so a half-written folder is never a bot. */
export function initialBotFiles(input: {
  readonly bot: BotFile;
  readonly purpose: string;
  readonly template: BotTemplate | null;
}): BotFolderFile[] {
  const { bot, purpose, template } = input;
  // The bot dates its memory lines in the machine's local day, so the first line does too.
  const created = new Date(bot.createdAt);
  const createdOn = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}-${String(created.getDate()).padStart(2, "0")}`;
  const skills = template?.skills ?? [];
  return [
    {
      relativePath: SOUL_FILE_NAME,
      contents: soulMarkdown({
        name: bot.name,
        purpose,
        ...(template ? { howIWork: template.howIWork } : {}),
      }),
    },
    { relativePath: AGENTS_FILE_NAME, contents: agentsMarkdown(bot.name) },
    { relativePath: CLAUDE_FILE_NAME, contents: claudeMarkdown() },
    { relativePath: MEMORY_FILE_NAME, contents: memoryMarkdown(createdOn, purpose) },
    ...skills.flatMap((skill) => [
      { relativePath: `.claude/skills/${skill.name}/SKILL.md`, contents: skillMarkdown(skill) },
      { relativePath: `.agents/skills/${skill.name}/SKILL.md`, contents: skillMarkdown(skill) },
    ]),
    { relativePath: BOT_FILE_NAME, contents: serializeBotFile(bot) },
  ];
}

/** The first paragraph of SOUL.md after the title: what the bot is for. */
export function purposeFromSoul(soul: string): string {
  const paragraphs = soul
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0 && !paragraph.startsWith("#"));
  return paragraphs[0] ?? "";
}
