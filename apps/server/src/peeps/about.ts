// @effect-diagnostics nodeBuiltinImport:off - needs lstat and the opened file's own stat, which FileSystem does not have.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

const MAX_READ = 8 * 1024;

/** One line of plain text: no control or direction characters, cut to `max`. */
export const oneLine = (text: string, max: number) => {
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean);
  return chars.length <= max ? clean : `${chars.slice(0, max - 1).join("")}…`;
};

/** The first paragraph after the title, as the bot's page reads it. */
const firstParagraph = (soul: string) =>
  soul
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .find((paragraph) => paragraph.length > 0 && !paragraph.startsWith("#")) ?? "";

/**
 * What a bot says it is for, out of its own SOUL.md. The bot can write that file, so a link out of
 * its folder is never followed: it would hand another bot the contents of any file.
 */
export async function readAbout(workspaceRoot: string): Promise<string> {
  const file = NodePath.join(workspaceRoot, "SOUL.md");
  try {
    const folder = await NodeFSP.lstat(workspaceRoot);
    const link = await NodeFSP.lstat(file);
    if (!folder.isDirectory() || !link.isFile() || link.nlink > 1) return "";
    const handle = await NodeFSP.open(file, "r");
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.ino !== link.ino) return "";
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAX_READ), 0, MAX_READ, 0);
      return oneLine(firstParagraph(buffer.toString("utf8", 0, bytesRead)), 200);
    } finally {
      await handle.close();
    }
  } catch {
    return "";
  }
}
