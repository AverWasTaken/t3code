/** Folder and path rules for bots. Paths belong to the bot's machine, which may be Windows. */

const BOTS_FOLDER_NAME = "bots";

const separatorOf = (path: string) => (path.includes("\\") && !path.includes("/") ? "\\" : "/");

const trimTrailingSeparators = (path: string) => {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.length === 0 || /^[A-Za-z]:$/.test(trimmed) ? path : trimmed;
};

function parentPath(path: string): string | null {
  const trimmed = trimTrailingSeparators(path);
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index <= 0) return null;
  return trimmed.slice(0, index);
}

export function joinMachinePath(base: string, ...parts: readonly string[]): string {
  const separator = separatorOf(base);
  return [trimTrailingSeparators(base), ...parts].join(separator);
}

/**
 * Where a machine keeps its bots: next to its managed projects folder, so
 * `~/.peeps/projects` gives `~/.peeps/bots`. `newProjectsRoot` comes from the server config.
 */
export function botsRootFor(newProjectsRoot: string | null | undefined): string | null {
  if (!newProjectsRoot) return null;
  const home = parentPath(newProjectsRoot);
  return home === null ? null : joinMachinePath(home, BOTS_FOLDER_NAME);
}

const comparablePath = (path: string) => trimTrailingSeparators(path).replaceAll("\\", "/");

/** True when `workspaceRoot` is a folder directly inside the machine's bots folder. */
export function isInBotsRoot(workspaceRoot: string, botsRoot: string | null): boolean {
  if (botsRoot === null) return false;
  const parent = parentPath(workspaceRoot);
  if (parent === null) return false;
  const a = comparablePath(parent);
  const b = comparablePath(botsRoot);
  // Windows paths compare without case; POSIX paths never contain a drive letter.
  return /^[A-Za-z]:/.test(b) ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Best guess while a machine's config is unknown, so a start page never opens in a bot's folder:
 * `~/.peeps/bots/leo`.
 */
export function looksLikeBotFolder(workspaceRoot: string): boolean {
  return /[\\/]\.[^\\/]+[\\/]bots[\\/][^\\/]+[\\/]*$/.test(workspaceRoot);
}

export function slugifyBotName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : "bot";
}

/** First folder name not in `taken` (compared without case): `leo`, `leo-2`, `leo-3`... */
export function uniqueBotSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugifyBotName(name);
  const lowerTaken = new Set(Array.from(taken, (entry) => entry.toLowerCase()));
  if (!lowerTaken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!lowerTaken.has(candidate)) return candidate;
  }
}

export const folderNameOf = (path: string): string => {
  const trimmed = trimTrailingSeparators(path);
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
};
