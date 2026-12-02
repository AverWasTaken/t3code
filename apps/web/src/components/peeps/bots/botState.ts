import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { request } from "@t3tools/client-runtime/rpc";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  ORCHESTRATION_V2_WS_METHODS,
  WS_METHODS,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useConnectedEnvironmentIds } from "../../../state/environments";
import { environmentProjects } from "../../../state/projects";
import { serverEnvironment } from "../../../state/server";
import { environmentThreadShells } from "../../../state/threads";
import { randomFaceSpec } from "../faces/faceSpec";
import { BOT_FILE_NAME, parseBotFile, type BotFile } from "./botFile";
import { botsRootFor, isInBotsRoot } from "./botFolder";
import { resolveBotMood, type BotMoodResult } from "./botMood";
import {
  maybeScheduledRun,
  startedBySchedule,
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
  /** False while `bot.json` has not been read yet (for example, the machine is offline). */
  readonly loaded: boolean;
  /** True when `bot.json` exists but could not be read; the bot page offers to repair it. */
  readonly broken: boolean;
}

const botKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  `${environmentId}:${projectId}`;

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

const botsRootAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    botsRootFor(get(serverEnvironment.configValueAtom(environmentId))?.newProjectsRoot),
  ).pipe(Atom.withLabel(`peeps:bots-root:${environmentId}`)),
);

const isBotProject = (
  project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">,
  botsRoot: string | null,
) => isInBotsRoot(project.workspaceRoot, botsRoot);

/**
 * Bot projects are the folders inside each machine's bots folder. Deciding by path keeps the
 * normal project list from flashing bots while `bot.json` files are still loading.
 */
export const botProjectsAtom = Atom.make((get) =>
  get(environmentProjects.projectsAtom).filter((project) =>
    isBotProject(project, get(botsRootAtom(project.environmentId))),
  ),
).pipe(Atom.withLabel("peeps:bot-projects"));

const botProjectKeysAtom = Atom.make(
  (get) =>
    new Set(get(botProjectsAtom).map((project) => botKey(project.environmentId, project.id))),
).pipe(Atom.withLabel("peeps:bot-project-keys"));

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
    if (read === null) return [placeholder(false)];
    // A folder in the bots folder without bot.json is not a bot (yet).
    if (read.exists === false) return [];
    const file = parseBotFile(read.contents, randomFaceSpec);
    return [file === null ? placeholder(true) : { ...base, loaded: true, broken: false, file }];
  }),
).pipe(Atom.withLabel("peeps:bots"));

export const useBots = () => useAtomValue(botsAtom);

export const useBotProjects = () => useAtomValue(botProjectsAtom);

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

/** Sidebar hook: the project list without bot projects (they have their own section). */
export function usePeepsVisibleProjects(
  projects: ReadonlyArray<EnvironmentProject>,
): ReadonlyArray<EnvironmentProject> {
  const botKeys = useAtomValue(botProjectKeysAtom);
  if (botKeys.size === 0) return projects;
  return projects.filter((project) => !botKeys.has(botKey(project.environmentId, project.id)));
}

/** Outside React: the projects a new thread may land in or be offered. */
export function readPeepsVisibleProjects(): ReadonlyArray<EnvironmentProject> {
  return appAtomRegistry
    .get(environmentProjects.projectsAtom)
    .filter((project) => !isPeepsBotProject({ ...project, projectId: project.id }));
}

/** A bot's folder is never where a new thread goes by default. */
export const isPeepsBotProjectKey = (key: string): boolean =>
  appAtomRegistry.get(botProjectKeysAtom).has(key);

export const isPeepsBotProject = (ref: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}): boolean => isPeepsBotProjectKey(botKey(ref.environmentId, ref.projectId));

const scheduledRunQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "peeps:scheduled-run",
  // How a thread began never changes, so one read per thread is enough.
  staleTimeMs: 24 * 60 * 60_000,
  idleTtlMs: 60 * 60_000,
  execute: (input: { readonly threadId: ThreadId }) =>
    request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, input).pipe(
      Effect.map(startedBySchedule),
    ),
});

/** Reading a thread's start is not free, so a backlog of runs is checked a few at a time. */
const RUN_CHECKS_AT_ONCE = 4;

const startedByScheduleAtom = Atom.make((get): ReadonlyMap<string, boolean> => {
  const botKeys = get(botProjectKeysAtom);
  const known = new Map<string, boolean>();
  let unknown = 0;
  if (botKeys.size === 0) return known;
  for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
    if (!botKeys.has(botKey(thread.environmentId, thread.projectId))) continue;
    if (!maybeScheduledRun(thread) || unknown >= RUN_CHECKS_AT_ONCE) continue;
    const result = get(
      scheduledRunQuery({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      }),
    );
    if (result._tag === "Success") known.set(thread.id, result.value);
    else if (result._tag === "Initial") unknown += 1;
  }
  return known;
}).pipe(Atom.withLabel("peeps:started-by-schedule"));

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
