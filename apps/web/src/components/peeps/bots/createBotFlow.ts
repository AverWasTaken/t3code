import type { ModelSelection, RuntimeMode } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { FaceSpec } from "../faces/faceSpec";
import { BOT_FILE_NAME, BOT_FILE_VERSION, serializeBotFile, type BotFile } from "./botFile";
import { initialBotFiles } from "./botFiles";
import { botsRootFor, joinMachinePath, uniqueBotSlug } from "./botFolder";
import type { BotTemplate } from "./botTemplates";

/** What creating a bot needs from the machine; `createBot` wires these to the real RPCs. */
export interface BotCreationPorts {
  readonly newProjectsRoot: string | null;
  readonly runtimeMode: RuntimeMode;
  /** Folder names of bots this machine already has. */
  readonly takenFolderNames: readonly string[];
  readonly folderExists: (path: string) => Promise<boolean>;
  readonly createProject: (input: {
    readonly title: string;
    readonly workspaceRoot: string;
    readonly model: ModelSelection;
  }) => Promise<{ readonly projectId: string; readonly workspaceRoot: string }>;
  readonly writeFile: (cwd: string, relativePath: string, contents: string) => Promise<void>;
  readonly createThread: (input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly title: string;
    readonly model: ModelSelection;
    readonly runtimeMode: RuntimeMode;
  }) => Promise<void>;
  /** Unregisters a half-made bot's project; its folder stays on disk. */
  readonly deleteProject: (projectId: string) => Promise<void>;
  readonly newThreadId: () => string;
  readonly newBotId: () => string;
  readonly now: () => Date;
}

export interface BotCreationRequest {
  /** The seed the face picker used, so the bot page offers the same face variants. */
  readonly id?: string;
  readonly name: string;
  readonly purpose: string;
  readonly face: FaceSpec;
  /** Saved in bot.json; null keeps "the machine's default". */
  readonly model: ModelSelection | null;
  /** The model actually used to start the chat. */
  readonly effectiveModel: ModelSelection;
  readonly template: BotTemplate | null;
}

export class BotCreationError extends Schema.TaggedError<BotCreationError>()("BotCreationError", {
  reason: Schema.Literals(["no-bots-folder", "no-free-folder"]),
}) {}

const MAX_FOLDER_ATTEMPTS = 20;

/**
 * Creates a bot: a project for its home folder, its files, and its main chat thread.
 * `bot.json` is written last, so a folder only counts as a bot once it is complete.
 */
export async function runBotCreation(request: BotCreationRequest, ports: BotCreationPorts) {
  const botsRoot = botsRootFor(ports.newProjectsRoot);
  if (botsRoot === null) throw new BotCreationError({ reason: "no-bots-folder" });
  const name = request.name.trim();

  const taken = new Set(ports.takenFolderNames);
  let workspaceRoot: string | null = null;
  for (let attempt = 0; attempt < MAX_FOLDER_ATTEMPTS && workspaceRoot === null; attempt += 1) {
    const slug = uniqueBotSlug(name, taken);
    const candidate = joinMachinePath(botsRoot, slug);
    // Never write a new bot over a folder that might hold an old one's memory.
    if (await ports.folderExists(candidate)) taken.add(slug);
    else workspaceRoot = candidate;
  }
  if (workspaceRoot === null) throw new BotCreationError({ reason: "no-free-folder" });

  const project = await ports.createProject({
    title: name,
    workspaceRoot,
    model: request.effectiveModel,
  });
  const threadId = ports.newThreadId();
  const bot: BotFile = {
    version: BOT_FILE_VERSION,
    id: request.id ?? ports.newBotId(),
    name,
    face: request.face,
    model: request.model,
    mainThreadId: threadId,
    template: request.template?.id ?? null,
    createdAt: ports.now().toISOString(),
  };
  const files = initialBotFiles({ bot, purpose: request.purpose, template: request.template });
  try {
    for (const file of files) {
      if (file.relativePath === BOT_FILE_NAME) continue;
      await ports.writeFile(project.workspaceRoot, file.relativePath, file.contents);
    }
    await ports.createThread({
      threadId,
      projectId: project.projectId,
      title: name,
      model: request.effectiveModel,
      runtimeMode: ports.runtimeMode,
    });
    await ports.writeFile(project.workspaceRoot, BOT_FILE_NAME, serializeBotFile(bot));
  } catch (cause) {
    // Without bot.json the project would sit hidden in the bots folder with no UI to remove it.
    await ports.deleteProject(project.projectId).catch(() => undefined);
    throw cause;
  }
  return { projectId: project.projectId, threadId, workspaceRoot: project.workspaceRoot, bot };
}
