import type { Project } from "./upstream.ts";

const trimSeparators = (path: string) => {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.length === 0 || /^[A-Za-z]:$/.test(trimmed) ? path : trimmed;
};

const comparable = (path: string) => {
  const slashed = trimSeparators(path).replaceAll("\\", "/");
  // Windows paths compare without case; POSIX paths never start with a drive letter.
  return /^[A-Za-z]:/.test(slashed) ? slashed.toLowerCase() : slashed;
};

/** The bot's folder name, or null. Same rule as `isInBotsRoot` in the app, so both agree who is a bot. */
export function botFolderName(workspaceRoot: string, baseDir: string): string | null {
  const trimmed = trimSeparators(workspaceRoot);
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (cut <= 0) return null;
  if (comparable(trimmed.slice(0, cut)) !== `${comparable(baseDir)}/bots`) return null;
  const name = trimmed.slice(cut + 1);
  // `name@machine` is a copy another machine's bot runs in; it is never a bot itself.
  return name.includes("@") || name.startsWith(".") ? null : name;
}

/** Where a bot's project sits. Whether the owner put it there is for the identity check. */
export const isInBotsFolder = (project: Pick<Project, "workspaceRoot">, baseDir: string) =>
  botFolderName(project.workspaceRoot, baseDir) !== null;

export const isBotProject = (project: Project, baseDir: string) =>
  !project.deleted && !project.archived && isInBotsFolder(project, baseDir);
