/**
 * A bot's standing instructions (AGENTS.md), and how an older bot gets the current ones. Codex reads
 * only this file, so it points at the soul and memory.
 */
export const AGENTS_FILE_NAME = "AGENTS.md";

/** The first Peeps, until 2026-12-02. */
const FIRST = (name: string) => `# Standing instructions

You are ${name}, a Peeps bot. This folder is your home: it holds who you are and what you remember.

## At the start of every task

Read \`SOUL.md\` (who you are and what you are for) and \`MEMORY.md\` (what you remember). Read them again even if you think you know them: the owner may have edited them, and your session may have started before the change.

## Memory

- \`MEMORY.md\` holds short dated lines, newest last: \`- YYYY-MM-DD: <fact>\`.
- Add a line when you learn something worth keeping: a preference, a decision, a fact about the owner's projects, when a recurring job last ran.
- Keep it under about 100 lines. Put longer notes in \`memory/<topic>.md\` and add a one-line pointer to it.
- Never write secrets, tokens or passwords into memory.

## Peeps tools

You run inside Peeps and have its \`t3-code\` tools. You can list, read, create and message other threads (\`t3_thread_list\`, \`t3_thread_read\`, \`create_threads\`, \`t3_thread_send\`, \`t3_thread_launch\`) and schedule tasks. When a job belongs to a code project, start or message a thread in that project instead of working on it from here.

## Scheduled runs

A message from one of your schedules starts a fresh thread in this folder. Do the job, write what is worth keeping to \`MEMORY.md\`, and finish with a short summary of what you did.

## Files

- \`bot.json\` belongs to the Peeps app. Do not edit it.
- Skills live in \`.claude/skills/\` and \`.agents/skills/\`.
`;

/** Adds Reminders. */
const WITH_REMINDERS = (name: string) => `# Standing instructions

You are ${name}, a Peeps bot. This folder is your home: it holds who you are and what you remember.

## At the start of every task

Read \`SOUL.md\` (who you are and what you are for) and \`MEMORY.md\` (what you remember). Read them again even if you think you know them: the owner may have edited them, and your session may have started before the change.

## Memory

- \`MEMORY.md\` holds short dated lines, newest last: \`- YYYY-MM-DD: <fact>\`.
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

A message from one of your schedules starts a fresh thread in this folder. Do the job, write what is worth keeping to \`MEMORY.md\`, and finish with a short summary of what you did.

## Files

- \`bot.json\` belongs to the Peeps app. Do not edit it.
- Skills live in \`.claude/skills/\` and \`.agents/skills/\`.
`;

/**
 * Every text bots were made with, oldest first; the last is the current one. To change the
 * instructions, add a new text at the end and leave the others alone: they are how an untouched
 * section is told from one the owner wrote (the test pins them).
 */
export const SHIPPED_INSTRUCTIONS: readonly ((name: string) => string)[] = [FIRST, WITH_REMINDERS];

export const currentInstructions = (name: string): string =>
  SHIPPED_INSTRUCTIONS[SHIPPED_INSTRUCTIONS.length - 1]!(name);

interface Section {
  /** Null for the text before the first heading. */
  readonly heading: string | null;
  readonly text: string;
}

export interface InstructionsChange {
  readonly kind: "added" | "changed" | "removed";
  readonly heading: string | null;
  readonly before: string | null;
  readonly after: string | null;
}

export interface InstructionsUpdate {
  readonly contents: string;
  readonly changes: readonly InstructionsChange[];
  /** Sections that changed in Peeps too, but that the owner had rewritten. */
  readonly kept: readonly string[];
}

const NAME_LINE = /^You are (.+), a Peeps bot\./m;

function splitSections(text: string): Section[] | null {
  const sections: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith("## ")) {
      sections.push({ heading: line.slice(3).trim(), lines: [] });
    }
    sections.at(-1)!.lines.push(line);
  }
  // Everything after a code block that never closes is code, so headings there mean nothing.
  if (fenced) return null;
  return sections.map(({ heading, lines }) => ({ heading, text: lines.join("\n") }));
}

const same = (left: Section, right: Section) => left.text.trim() === right.text.trim();

const find = (sections: readonly Section[], heading: string | null) =>
  sections.find((section) => section.heading === heading);

/** The shipped text the file came from: most sections word for word, newest when tied. */
function baseOf(mine: readonly Section[], shipped: readonly (readonly Section[])[]) {
  let best: { readonly sections: readonly Section[]; readonly score: number } | null = null;
  for (const sections of shipped) {
    const matches = sections.filter((section) => {
      const own = find(mine, section.heading);
      return own !== undefined && same(own, section);
    }).length;
    const missing = sections.filter((section) => find(mine, section.heading) === undefined).length;
    if (matches > 0 && (best === null || matches - missing >= best.score)) {
      best = { sections, score: matches - missing };
    }
  }
  return best?.sections ?? null;
}

/** Peeps' own sections end in one blank line; the owner's are put back as they were. */
const asWritten = (section: Section): Section => ({
  ...section,
  text: `${section.text.trimEnd()}\n`,
});

/**
 * Brings an instructions file up to date section by section. Only sections that still read exactly
 * as Peeps wrote them change; everything the owner wrote, changed or deleted stays. Null when
 * there is nothing to do, or nothing in the file is Peeps' own any more.
 */
export function planInstructionsUpdate(file: string): InstructionsUpdate | null {
  const mine = splitSections(file.replace(/\r\n/g, "\n"));
  if (mine === null) return null;
  const name = NAME_LINE.exec(mine[0]!.text)?.[1] ?? "";
  const shipped = SHIPPED_INSTRUCTIONS.map((text) => splitSections(text(name)) ?? []);
  const base = baseOf(mine, shipped);
  if (base === null) return null;
  const current = shipped[shipped.length - 1]!;
  const changes: InstructionsChange[] = [];
  const kept: string[] = [];
  const next = [...mine];
  let after = 0;
  for (const section of current) {
    const at = next.findIndex((entry) => entry.heading === section.heading);
    const own = next[at];
    const old = find(base, section.heading);
    if (own === undefined) {
      // In the text it came from, so the owner deleted it.
      if (old !== undefined) continue;
      const previous = next[after]!;
      if (previous.text !== "" && !previous.text.endsWith("\n")) {
        next[after] = { ...previous, text: `${previous.text}\n` };
      }
      next.splice(after + 1, 0, asWritten(section));
      after += 1;
      changes.push({
        kind: "added",
        heading: section.heading,
        before: null,
        after: section.text.trim(),
      });
      continue;
    }
    after = at;
    if (same(own, section)) continue;
    const twice = next.filter((entry) => entry.heading === section.heading).length > 1;
    if (old !== undefined && same(own, old) && !twice) {
      next[at] = asWritten(section);
      changes.push({
        kind: "changed",
        heading: section.heading,
        before: own.text.trim(),
        after: section.text.trim(),
      });
    } else if (old === undefined || !same(old, section)) {
      kept.push(section.heading ?? "");
    }
  }
  for (const old of base) {
    if (find(current, old.heading) !== undefined) continue;
    const at = next.findIndex((entry) => entry.heading === old.heading && same(entry, old));
    if (at < 0) continue;
    changes.push({
      kind: "removed",
      heading: old.heading,
      before: next[at]!.text.trim(),
      after: null,
    });
    next.splice(at, 1);
  }
  if (changes.length === 0) return null;
  const lines = file.split("\n").length - 1;
  const crlf = file.split("\r\n").length - 1;
  const contents = next.map((section) => section.text).join("\n");
  return {
    contents: 2 * crlf > lines ? contents.replace(/\n/g, "\r\n") : contents,
    changes,
    kept: kept.filter((heading) => heading !== ""),
  };
}
