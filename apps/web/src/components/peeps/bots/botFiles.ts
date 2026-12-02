import { BOT_FILE_NAME, serializeBotFile, type BotFile } from "./botFile";
import { AGENTS_FILE_NAME, currentInstructions } from "./botInstructions";
import type { BotSkill, BotTemplate } from "./botTemplates";

export interface BotFolderFile {
  readonly relativePath: string;
  readonly contents: string;
}

export const SOUL_FILE_NAME = "SOUL.md";
const MEMORY_FILE_NAME = "MEMORY.md";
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
    { relativePath: AGENTS_FILE_NAME, contents: currentInstructions(bot.name) },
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
