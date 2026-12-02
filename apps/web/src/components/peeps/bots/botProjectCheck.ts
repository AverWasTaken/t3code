import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

let check: (ref: ProjectRef) => boolean = () => false;

// lib/chatThreadActions loads while the connection runtime is still being built, so it cannot
// import app state. botProjects hands the real check over once it loads.
export const provideBotProjectCheck = (next: (ref: ProjectRef) => boolean): void => {
  check = next;
};

/** Names the project a new thread would go to, which is never a bot's. */
export const peepsProjectTitle = (
  project:
    | { readonly environmentId: EnvironmentId; readonly id: ProjectId; readonly title: string }
    | null
    | undefined,
): string | null =>
  project && !check({ environmentId: project.environmentId, projectId: project.id })
    ? project.title
    : null;

/** A bot's folder is never where a new thread goes by default. */
export const isPeepsBotProject = (ref: ProjectRef): boolean => check(ref);
