import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { environmentProjects } from "../../../state/projects";
import { serverEnvironment } from "../../../state/server";
import { botsRootFor, isInBotsRoot } from "./botFolder";

// Core T3 files import this, so it stays small: which projects are bots, and nothing else.

export const botKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  `${environmentId}:${projectId}`;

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

export const botProjectKeysAtom = Atom.make(
  (get) =>
    new Set(get(botProjectsAtom).map((project) => botKey(project.environmentId, project.id))),
).pipe(Atom.withLabel("peeps:bot-project-keys"));

export const useBotProjects = () => useAtomValue(botProjectsAtom);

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
