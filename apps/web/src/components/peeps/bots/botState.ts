import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { request } from "@t3tools/client-runtime/rpc";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcQueryAtomFamily,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentAuthorizationError,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectReadFileError,
  WS_METHODS,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useConnectedEnvironmentIds } from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import { environmentThreadShells } from "../../../state/threads";
import { randomFaceSpec } from "../faces/faceSpec";
import { BOT_FILE_NAME, parseBotFile, type BotFile } from "./botFile";
import { recallBotFile, rememberBotFile } from "./botFileMemory";
import { resolveBotMood, type BotMoodResult } from "./botMood";
import { botKey, botProjectKeysAtom, botProjectsAtom } from "./botProjects";
import {
  firstMessageId,
  isScheduleMessage,
  maybeScheduledRun,
  withoutBotOwnedThreads,
  type BotOwnedThreads,
} from "./botThreads";

export interface PeepsBot {
  /** `<environmentId>:<projectId>`, the same key shape the sidebar uses for projects. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly file: BotFile;
  /** False while `bot.json` has not been read yet; `file` is then the last one read here, if any. */
  readonly loaded: boolean;
  /** True when the machine answered but `bot.json` is missing or makes no sense. */
  readonly broken: boolean;
}

/** `bot.json` reads. Refreshed after the app writes the file and when a bot page opens. */
export const botFileQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:bot-file",
  tag: WS_METHODS.projectsReadFile,
  staleTimeMs: 30_000,
  idleTtlMs: 10 * 60_000,
  // Another client may be creating this bot right now: keep asking until bot.json shows up.
  refreshIntervalMs: 10_000,
  isFinal: (result) => result.exists !== false,
});

const botFileAtomFor = (project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">) =>
  botFileQuery({
    environmentId: project.environmentId,
    input: { cwd: project.workspaceRoot, relativePath: BOT_FILE_NAME },
  });

export function refreshBotFile(
  project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">,
): void {
  appAtomRegistry.refresh(botFileAtomFor(project));
}

const isProjectReadFileError = Schema.is(ProjectReadFileError);
const isEnvironmentAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** Reads `bot.json` again and waits for it, so a page opened next starts from the new file. */
export const readBotFileNow = (
  project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">,
) =>
  executeAtomQuery(appAtomRegistry, botFileAtomFor(project), {
    label: "Read bot file",
    reportFailure: false,
    refresh: true,
  });

/** The machine itself said no. A lost connection fails too, but that passes by itself. */
export function machineRefused(result: AsyncResult.AsyncResult<unknown, unknown>): boolean {
  const error = Option.getOrUndefined(AsyncResult.error(result));
  return isProjectReadFileError(error) || isEnvironmentAuthorizationError(error);
}

const botsAtom = Atom.make((get): readonly PeepsBot[] =>
  get(botProjectsAtom).flatMap((project): PeepsBot[] => {
    const result = get(botFileAtomFor(project));
    const read = AsyncResult.getOrElse(result, () => null);
    const base = {
      key: botKey(project.environmentId, project.id),
      environmentId: project.environmentId,
      projectId: project.id,
      workspaceRoot: project.workspaceRoot,
    };
    const placeholder = (broken: boolean): PeepsBot => ({
      ...base,
      loaded: broken,
      broken,
      file: {
        version: 1,
        id: project.id,
        name: project.title,
        face: randomFaceSpec(project.id),
        model: project.defaultModelSelection,
        mainThreadId: null,
        template: null,
        createdAt: project.createdAt,
      },
    });
    if (read === null) {
      const broken = machineRefused(result);
      const last = broken ? null : recallBotFile(base.key);
      const file = last === null ? null : parseBotFile(last, randomFaceSpec);
      return [
        file === null
          ? { ...placeholder(false), broken }
          : { ...base, loaded: false, broken, file },
      ];
    }
    // A folder in the bots folder without bot.json is not a bot (yet).
    if (read.exists === false) return [];
    const file = parseBotFile(read.contents, randomFaceSpec);
    if (file === null) return [placeholder(true)];
    rememberBotFile(base.key, read.contents);
    return [{ ...base, loaded: true, broken: false, file }];
  }),
).pipe(Atom.withLabel("peeps:bots"));

export const useBots = () => useAtomValue(botsAtom);

export function useBot(environmentId: EnvironmentId, projectId: ProjectId): PeepsBot | null {
  const bots = useBots();
  return (
    bots.find((bot) => bot.environmentId === environmentId && bot.projectId === projectId) ?? null
  );
}

/** Threads of one bot, newest first. */
export function useBotThreads(bot: Pick<PeepsBot, "environmentId" | "projectId"> | null) {
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  if (bot === null) return EMPTY_THREADS;
  return threads
    .filter(
      (thread) => thread.environmentId === bot.environmentId && thread.projectId === bot.projectId,
    )
    .toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

const EMPTY_THREADS: readonly EnvironmentThreadShell[] = [];

const scheduledRunQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:scheduled-run",
  staleTimeMs: 24 * 60 * 60_000,
  idleTtlMs: 60 * 60_000,
  execute: (input: { readonly threadId: ThreadId }) =>
    request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, input).pipe(
      Effect.map(firstMessageId),
    ),
});

/** Reading a thread's start is not free, so a backlog of runs is checked a few at a time. */
const RUN_CHECKS_AT_ONCE = 4;

// How a thread began never changes. Kept outside the atoms so that a reconnect does not read
// every run again and an offline machine does not forget.
const knownStarts = new Map<string, string | null>();

/** The first message of each thread the server may have started, by thread id. */
const threadStartsAtom = Atom.make((get): ReadonlyMap<string, string> => {
  const botKeys = get(botProjectKeysAtom);
  const started = new Map<string, string>();
  if (botKeys.size === 0) return started;
  // Counted per machine, so one that is offline does not hold up the others.
  const reading = new Map<EnvironmentId, number>();
  for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
    if (!botKeys.has(botKey(thread.environmentId, thread.projectId))) continue;
    if (!maybeScheduledRun(thread)) continue;
    const key = `${thread.environmentId}:${thread.id}`;
    const busy = reading.get(thread.environmentId) ?? 0;
    if (!knownStarts.has(key) && busy < RUN_CHECKS_AT_ONCE) {
      const result = get(
        scheduledRunQuery({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        }),
      );
      if (result._tag === "Success") knownStarts.set(key, result.value);
      else reading.set(thread.environmentId, busy + 1);
    }
    const known = knownStarts.get(key);
    if (known !== undefined && known !== null) started.set(thread.id, known);
  }
  return started;
}).pipe(Atom.withLabel("peeps:thread-starts"));

const startedByScheduleAtom = Atom.make(
  (get): ReadonlyMap<string, boolean> =>
    new Map([...get(threadStartsAtom)].map(([id, message]) => [id, isScheduleMessage(message)])),
).pipe(Atom.withLabel("peeps:started-by-schedule"));

/** A bot's threads by the message they began with, to find the run a web call started. */
export function useBotThreadsByStart(
  bot: Pick<PeepsBot, "environmentId" | "projectId">,
): ReadonlyMap<string, EnvironmentThreadShell> {
  const threads = useBotThreads(bot);
  const starts = useAtomValue(threadStartsAtom);
  return new Map(
    threads.flatMap((thread) => {
      const start = starts.get(thread.id);
      return start === undefined ? [] : [[start, thread] as const];
    }),
  );
}

/** What each bot page owns. Anything not read yet owns nothing, so its threads stay listed. */
const botOwnedThreadsAtom = Atom.make((get): ReadonlyMap<string, BotOwnedThreads> => {
  const titles = new Map<string, Set<string>>();
  const projects = get(botProjectsAtom);
  for (const environmentId of new Set(projects.map((project) => project.environmentId))) {
    const live = AsyncResult.getOrElse(
      get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} })),
      () => null,
    );
    for (const task of live?.tasks ?? []) {
      const key = botKey(environmentId, task.projectId);
      titles.set(key, (titles.get(key) ?? new Set()).add(task.title));
    }
  }
  const runs = get(startedByScheduleAtom);
  const mainThreads = new Map(get(botsAtom).map((bot) => [bot.key, bot.file.mainThreadId]));
  return new Map(
    projects.map((project) => {
      const key = botKey(project.environmentId, project.id);
      return [
        key,
        {
          mainThreadId: mainThreads.get(key) ?? null,
          scheduleTitles: titles.get(key) ?? new Set<string>(),
          startedBySchedule: runs,
        },
      ];
    }),
  );
}).pipe(Atom.withLabel("peeps:bot-owned-threads"));

/** Sidebar hook: the thread list without the bot chats and scheduled runs the bot page lists. */
export function usePeepsVisibleThreadShells(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return withoutBotOwnedThreads(threads, useAtomValue(botOwnedThreadsAtom));
}

/** A bot's mood from its real state; re-evaluated each minute so "done" settles back to idle. */
export function useBotMood(bot: Pick<PeepsBot, "environmentId" | "projectId">): BotMoodResult {
  const threads = useBotThreads(bot);
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  const nowMinute = useNowMinute();
  return resolveBotMood({
    connected,
    threads,
    nowMs: Date.parse(`${nowMinute}:00.000Z`),
  });
}
