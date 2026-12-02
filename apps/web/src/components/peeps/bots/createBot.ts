import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_RUNTIME_MODE,
  ProjectId,
  ThreadId,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { m } from "../../../i18n/messages";
import { newProjectId, newThreadId, randomUUID } from "../../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../../providerInstances";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { filesystemEnvironment } from "../../../state/filesystem";
import { projectEnvironment } from "../../../state/projects";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import { threadEnvironment } from "../../../state/threads";
import { botClickCommand, botStandingQuery } from "../activity/peepsApi";
import type { FaceSpec } from "../faces/faceSpec";
import { BOT_FILE_NAME, serializeBotFile, type BotFile } from "./botFile";
import { folderNameOf } from "./botFolder";
import { botProjectsAtom } from "./botProjects";
import { readBotFileNow, refreshBotFile, type PeepsBot } from "./botState";
import type { BotTemplate } from "./botTemplates";
import { BotCreationError, runBotCreation } from "./createBotFlow";

const isBotCreationError = Schema.is(BotCreationError);

export interface CreateBotInput {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly purpose: string;
  readonly face: FaceSpec;
  /** Null picks the machine's default model. */
  readonly model: ModelSelection | null;
  readonly template: BotTemplate | null;
}

export interface CreatedBot {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string;
}

function failureMessage(result: Parameters<typeof squashAtomCommandFailure>[0]): string {
  return thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred."));
}

/** The model a new bot uses when the owner leaves it on the default. */
export function defaultBotModel(environmentId: EnvironmentId): ModelSelection | null {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  if (config === null) return null;
  return (
    config.settings.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(config.providers, config.settings, null)
  );
}

async function folderExists(environmentId: EnvironmentId, path: string): Promise<boolean> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    filesystemEnvironment.getMetadata({ environmentId, input: { paths: [path] } }),
    { label: "Check bot folder", reportFailure: false, refresh: true },
  );
  // Unknown counts as taken.
  return result._tag === "Failure" || result.value.entries[0] !== null;
}

/** Creates a bot on one machine through T3's own project, file and thread RPCs. */
export async function createBot(input: CreateBotInput): Promise<CreatedBot> {
  const { environmentId } = input;
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  if (config === null) {
    throw new Error(m(msg("This machine isn't connected, or Peeps on it needs an update.")));
  }
  const effectiveModel = input.model ?? defaultBotModel(environmentId);
  if (effectiveModel === null) {
    throw new Error(m(msg("Set up a provider on this machine before creating a bot.")));
  }
  try {
    const created = await runBotCreation(
      {
        id: input.id,
        name: input.name,
        purpose: input.purpose,
        face: input.face,
        model: input.model,
        effectiveModel,
        template: input.template,
      },
      {
        newProjectsRoot: config.newProjectsRoot ?? null,
        // "Normal", also as the new bot's permissions below.
        runtimeMode: offeredMode(environmentId, effectiveModel, "auto"),
        takenFolderNames: appAtomRegistry
          .get(botProjectsAtom)
          .filter((project) => project.environmentId === environmentId)
          .map((project) => folderNameOf(project.workspaceRoot)),
        folderExists: (path) => folderExists(environmentId, path),
        createProject: async ({ title, workspaceRoot, model }) => {
          const result = await runAtomCommand(
            appAtomRegistry,
            projectEnvironment.create,
            {
              environmentId,
              input: {
                projectId: newProjectId(),
                title,
                workspaceRoot,
                createWorkspaceRootIfMissing: true,
                defaultModelSelection: model,
              },
            },
            { label: "Create bot folder", reportFailure: false },
          );
          if (result._tag === "Failure") throw new Error(failureMessage(result));
          return { projectId: result.value.id, workspaceRoot: result.value.workspaceRoot };
        },
        writeFile: (cwd, relativePath, contents) =>
          writeBotFile(environmentId, cwd, relativePath, contents),
        createThread: async ({ threadId, projectId, title, model, runtimeMode }) => {
          const result = await runAtomCommand(
            appAtomRegistry,
            threadEnvironment.create,
            {
              environmentId,
              input: {
                threadId: ThreadId.make(threadId),
                projectId: ProjectId.make(projectId),
                title,
                modelSelection: model,
                runtimeMode,
                interactionMode: "default",
                branch: null,
                worktreePath: null,
              },
            },
            { label: "Create bot chat", reportFailure: false },
          );
          if (result._tag === "Failure") throw new Error(failureMessage(result));
        },
        deleteProject: (projectId) => removeBotProject(environmentId, ProjectId.make(projectId)),
        newThreadId: () => newThreadId(),
        newBotId: () => randomUUID(),
        now: () => new Date(),
      },
    );
    await readBotFileNow({ environmentId, workspaceRoot: created.workspaceRoot });
    // A machine that doesn't know permissions says so; the bot is made either way.
    await runAtomCommand(
      appAtomRegistry,
      botClickCommand,
      {
        environmentId,
        input: {
          projectId: ProjectId.make(created.projectId),
          click: "preset",
          preset: "normal",
          seen: null,
        },
      },
      { label: "Set bot permissions", reportFailure: false },
    );
    return {
      environmentId,
      projectId: ProjectId.make(created.projectId),
      threadId: ThreadId.make(created.threadId),
      workspaceRoot: created.workspaceRoot,
    };
  } catch (cause) {
    if (isBotCreationError(cause)) {
      throw new Error(
        cause.reason === "no-bots-folder"
          ? m(msg("This machine isn't connected, or Peeps on it needs an update."))
          : m(msg("Could not find an available folder for this bot.")),
        { cause },
      );
    }
    throw cause;
  }
}

export async function writeBotFile(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  contents: string,
): Promise<void> {
  const written = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.writeFile,
    { environmentId, input: { cwd, relativePath, contents } },
    { label: "Write bot file", reportFailure: false },
  );
  if (written._tag === "Failure") throw new Error(failureMessage(written));
}

/** The mode itself, or the nearest one below that the model offers. */
export function offeredMode(
  environmentId: EnvironmentId,
  model: ModelSelection,
  mode: RuntimeMode,
): RuntimeMode {
  const providers =
    appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const supported = providers.find(
    (provider) => provider.instanceId === model.instanceId,
  )?.supportedRuntimeModes;
  if (supported === undefined || supported.length === 0 || supported.includes(mode)) return mode;
  return (
    MODES_DOWN.slice(MODES_DOWN.indexOf(mode)).find((lower) => supported.includes(lower)) ??
    "approval-required"
  );
}

const MODES_DOWN: readonly RuntimeMode[] = [
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
];

/** A new main chat starts at the bot's permissions, or as T3 starts chats when none are set. */
async function chatMode(bot: PeepsBot, model: ModelSelection): Promise<RuntimeMode> {
  const standing = await executeAtomQuery(
    appAtomRegistry,
    botStandingQuery({ environmentId: bot.environmentId, input: { projectId: bot.projectId } }),
    { label: "Read bot permissions", reportFailure: false, refresh: true },
  );
  const mode =
    standing._tag === "Success" && standing.value.state === "ready"
      ? standing.value.policy?.mode
      : undefined;
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(bot.environmentId));
  return mode === undefined
    ? (config?.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE)
    : offeredMode(bot.environmentId, model, mode as RuntimeMode);
}

/** A bot's fresh main chat. The chat it had stays, listed with the bot's other ones. */
export async function startBotChat(bot: PeepsBot): Promise<void> {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(bot.environmentId));
  const model = bot.file.model ?? defaultBotModel(bot.environmentId);
  if (config === null || model === null) {
    throw new Error(m(msg("This machine isn't connected, or Peeps on it needs an update.")));
  }
  const threadId = newThreadId();
  const created = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.create,
    {
      environmentId: bot.environmentId,
      input: {
        threadId,
        projectId: bot.projectId,
        title: bot.file.name,
        modelSelection: model,
        runtimeMode: await chatMode(bot, model),
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    },
    { label: "Start bot chat", reportFailure: false },
  );
  if (created._tag === "Failure") throw new Error(failureMessage(created));
  await saveBotFile(bot, { ...bot.file, mainThreadId: threadId });
}

/** Saves a changed `bot.json` and re-reads it so every view shows the file's new contents. */
export async function saveBotFile(
  bot: { readonly environmentId: EnvironmentId; readonly workspaceRoot: string },
  file: BotFile,
): Promise<void> {
  await writeBotFile(bot.environmentId, bot.workspaceRoot, BOT_FILE_NAME, serializeBotFile(file));
  refreshBotFile(bot);
}

/** Unregisters a bot's project (and its threads) in Peeps; the folder and its files stay on disk. */
export async function removeBotProject(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): Promise<void> {
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.delete,
    { environmentId, input: { projectId, force: true } },
    { label: "Remove bot", reportFailure: false },
  );
  if (result._tag === "Failure") throw new Error(failureMessage(result));
}
