import { ModelSelection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { normalizeFaceSpec, type FaceSpec } from "../faces/faceSpec";

export const BOT_FILE_NAME = "bot.json";
export const BOT_FILE_VERSION = 1;

/**
 * What `bot.json` holds. The bot's folder is the source of truth: the UI re-reads this file
 * and never keeps its own copy of bot settings.
 */
export interface BotFile {
  readonly version: typeof BOT_FILE_VERSION;
  readonly id: string;
  readonly name: string;
  readonly face: FaceSpec;
  /** Model for the bot's chat and its scheduled runs; null means the machine's default. */
  readonly model: ModelSelection | null;
  /** The bot's main chat thread; null until the first thread exists. */
  readonly mainThreadId: string | null;
  readonly template: string | null;
  readonly createdAt: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const decodeModel = Schema.decodeUnknownOption(ModelSelection);
const parseModel = (value: unknown): ModelSelection | null =>
  value === null || value === undefined ? null : Option.getOrNull(decodeModel(value));

/**
 * Reads `bot.json` text. People edit this file by hand, so anything unreadable is tolerated
 * where possible: a broken face gets a fresh one from the bot id, a broken model falls back
 * to the default. Only a missing name or id makes the folder "not a bot".
 */
export function parseBotFile(
  text: string,
  fallbackFace: (seedText: string) => FaceSpec,
): BotFile | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  const id = nonEmptyString(raw.id);
  const name = nonEmptyString(raw.name);
  if (id === null || name === null) return null;
  return {
    version: BOT_FILE_VERSION,
    id,
    name: name.slice(0, 80),
    face: normalizeFaceSpec(raw.face) ?? fallbackFace(id),
    model: parseModel(raw.model),
    mainThreadId: nonEmptyString(raw.mainThreadId),
    template: nonEmptyString(raw.template),
    createdAt: nonEmptyString(raw.createdAt) ?? new Date(0).toISOString(),
  };
}

export const serializeBotFile = (bot: BotFile): string => `${JSON.stringify(bot, null, 2)}\n`;
