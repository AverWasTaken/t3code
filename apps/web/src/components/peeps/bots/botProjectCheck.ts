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

/** A bot's folder is never where a new thread goes by default. */
export const isPeepsBotProject = (ref: ProjectRef): boolean => check(ref);
