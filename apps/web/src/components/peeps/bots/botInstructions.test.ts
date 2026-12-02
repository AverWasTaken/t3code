import { describe, expect, it } from "vite-plus/test";

import {
  currentInstructions,
  planInstructionsUpdate,
  SHIPPED_INSTRUCTIONS,
} from "./botInstructions";

const FIRST = SHIPPED_INSTRUCTIONS[0]!;

/** Small and stable: enough to notice that a text bots were made with was edited. */
const fingerprint = (text: string) =>
  [...text].reduce((hash, char) => (Math.imul(hash, 31) + char.codePointAt(0)!) | 0, 7);

describe("the shipped instructions", () => {
  it("stay as bots got them; a change is a new text at the end", () => {
    expect(SHIPPED_INSTRUCTIONS.map((text) => fingerprint(text("Sunny")))).toMatchInlineSnapshot(`
      [
        1758879384,
        -1607440242,
      ]
    `);
  });
});

describe("planInstructionsUpdate", () => {
  it("has nothing for a bot that is up to date", () => {
    expect(planInstructionsUpdate(currentInstructions("Sunny"))).toBeNull();
    expect(planInstructionsUpdate(currentInstructions("Sunny").replace(/\n/g, "\r\n"))).toBeNull();
  });

  it.each(["Sunny", "Dr. $1 (the 2nd), a Peeps bot", "Żółw"])("brings %s up to date", (name) => {
    const update = planInstructionsUpdate(FIRST(name));
    expect(update?.contents).toBe(currentInstructions(name));
    expect(update?.kept).toEqual([]);
    expect(update?.changes.map(({ kind, heading }) => [kind, heading])).toEqual([
      ["added", "Reminders"],
    ]);
    expect(planInstructionsUpdate(update!.contents)).toBeNull();
  });

  it("keeps Windows line ends", () => {
    const update = planInstructionsUpdate(FIRST("Sunny").replace(/\n/g, "\r\n"));
    expect(update?.contents).toBe(currentInstructions("Sunny").replace(/\n/g, "\r\n"));
  });

  it("keeps every word the owner wrote, where they wrote it", () => {
    const mine = FIRST("Sunny")
      .replace("- Never write secrets", "- Call me Jo.\n- Never write secrets")
      .replace("## Files", "## My rules\n\n\n\nAlways in German.\n## Files")
      .concat("\nPS: be kind.");
    const update = planInstructionsUpdate(mine)!;
    const added = update.changes[0]!.after!;
    expect(update.changes).toHaveLength(1);
    // Taking the added section out again gives the owner's file back, letter for letter.
    expect(update.contents.replace(`${added}\n\n`, "")).toBe(mine);
  });

  it("adds at the end of a file without a last line break", () => {
    const head = FIRST("Sunny").split("## Scheduled runs")[0]!.trimEnd();
    const update = planInstructionsUpdate(head)!;
    expect(update.contents.startsWith(`${head}\n\n## Reminders\n`)).toBe(true);
    // Sections the owner deleted stay away.
    expect(update.contents).not.toContain("## Scheduled runs");
    expect(update.contents.endsWith("\n")).toBe(true);
  });

  it("never touches a section the owner wrote under the same heading", () => {
    const mine = FIRST("Sunny").replace("## Files", "## Reminders\n\nNever remind me.\n\n## Files");
    expect(planInstructionsUpdate(mine)).toBeNull();
  });

  it("reads a heading in a code block as the owner's text", () => {
    const mine = FIRST("Sunny").replace("## Files", "```\n## Reminders\n```\n\n## Files");
    const update = planInstructionsUpdate(mine)!;
    expect(update.contents).toContain("```\n## Reminders\n```");
    expect(update.contents.split("\n## Reminders\n")).toHaveLength(3);
  });

  it("leaves a file with a code block that never closes alone", () => {
    const mine = FIRST("Sunny").replace("## Scheduled runs", "```\n## Scheduled runs");
    expect(planInstructionsUpdate(mine)).toBeNull();
  });

  it("goes by most of the file for the line ends", () => {
    const update = planInstructionsUpdate(FIRST("Sunny").replace("\n", "\r\n"))!;
    expect(update.contents).not.toContain("\r\n");
  });

  it("leaves a file that is all the owner's alone", () => {
    for (const text of ["", "# Mine\n\nDo as I say.\n", "## Reminders\n\nMine.\n"]) {
      expect(planInstructionsUpdate(text)).toBeNull();
    }
  });
});
