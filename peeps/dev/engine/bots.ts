// one-way copy of bots from the installed Peeps into Peeps Dev. only the files that make up who a
// bot is: no threads, no database, no keys. a bot Peeps Dev already has is left alone.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const FILES = ["SOUL.md", "AGENTS.md", "CLAUDE.md", "MEMORY.md"];
const FOLDERS = ["memory", ".claude/skills", ".agents/skills"];
const BOT_FILE = "bot.json";
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// a person can put anything in a skill folder
const SECRET =
  /^\.env|\.(pem|key|pfx|p12|sqlite3?|db)$|^(id_rsa|id_ed25519|credentials|secrets?)\b/i;

export interface BotCopy {
  readonly folder: string;
  readonly name: string;
  readonly path: string;
}

export interface BotCopyResult {
  readonly copied: BotCopy[];
  readonly alreadyThere: string[];
  readonly failed: string[];
}

function copyFile(from: string, to: string) {
  const info = NodeFS.lstatSync(from, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > MAX_FILE_BYTES || SECRET.test(NodePath.basename(from))) return;
  NodeFS.mkdirSync(NodePath.dirname(to), { recursive: true });
  NodeFS.copyFileSync(from, to);
}

function copyFolder(from: string, to: string) {
  // lstat: a link could point anywhere, so links are not followed
  if (!NodeFS.lstatSync(from, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const entry of NodeFS.readdirSync(from, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const source = NodePath.join(from, entry.name);
    const target = NodePath.join(to, entry.name);
    if (entry.isDirectory()) copyFolder(source, target);
    else copyFile(source, target);
  }
}

export function listBots(botsDir: string): string[] {
  if (!NodeFS.existsSync(botsDir)) return [];
  return NodeFS.readdirSync(botsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => NodeFS.existsSync(NodePath.join(botsDir, name, BOT_FILE)));
}

/**
 * Copies and registers one bot at a time. A bot whose copy or `register` fails is taken back out, so
 * the next try starts clean.
 */
export async function copyBots(
  fromBotsDir: string,
  toBotsDir: string,
  register: (bot: BotCopy) => Promise<void>,
): Promise<BotCopyResult> {
  const result: BotCopyResult = { copied: [], alreadyThere: [], failed: [] };
  for (const folder of listBots(fromBotsDir)) {
    const from = NodePath.join(fromBotsDir, folder);
    const to = NodePath.join(toBotsDir, folder);
    if (NodeFS.existsSync(to)) {
      result.alreadyThere.push(folder);
      continue;
    }
    try {
      const bot = JSON.parse(NodeFS.readFileSync(NodePath.join(from, BOT_FILE), "utf8"));
      NodeFS.mkdirSync(to, { recursive: true });
      for (const file of FILES) copyFile(NodePath.join(from, file), NodePath.join(to, file));
      for (const name of FOLDERS) copyFolder(NodePath.join(from, name), NodePath.join(to, name));
      // its chat lives in the other app's database. with none set, Peeps opens a fresh one
      const own = JSON.stringify({ ...bot, mainThreadId: null }, null, 2);
      NodeFS.writeFileSync(NodePath.join(to, BOT_FILE), `${own}\n`);
      const named = typeof bot?.name === "string" ? bot.name.trim() : "";
      const copy = { folder, name: named === "" ? folder : named, path: to };
      await register(copy);
      result.copied.push(copy);
    } catch {
      NodeFS.rmSync(to, { recursive: true, force: true });
      result.failed.push(folder);
    }
  }
  return result;
}
