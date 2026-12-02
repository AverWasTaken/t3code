// decides what an update needs: nothing, a hot reload, or a restart.

export type UpdateKind = "none" | "hot" | "restart";

const IGNORED: readonly RegExp[] = [
  /\.md$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /^(docs|evals|infra|native|packaging|skills|third-party-licenses)\//,
  /^\.[^/]+\//,
  /^apps\/(mobile|marketing)\//,
  // brand and launcher sources. what they do to the app shows up as app files in the branded diff
  /^peeps\//,
];

// vite watches these. everything else in apps/web (vite config, plugins) only counts at start
const HOT = /^apps\/web\/(src\/|public\/|index\.html$)/;

export function classifyFile(file: string): UpdateKind {
  if (IGNORED.some((pattern) => pattern.test(file))) return "none";
  return HOT.test(file) ? "hot" : "restart";
}

export function classifyUpdate(files: readonly string[]): UpdateKind {
  const kinds = new Set(files.map(classifyFile));
  if (kinds.has("restart")) return "restart";
  return kinds.has("hot") ? "hot" : "none";
}

/** Web modules worth asking vite for after an update, so a file that does not compile is caught. */
export function probeUrls(files: readonly string[], limit = 60): string[] {
  return files
    .filter(
      (file) =>
        /^apps\/web\/src\/.+\.(tsx?|css)$/.test(file) &&
        !/\.d\.ts$/.test(file) &&
        classifyFile(file) === "hot",
    )
    .slice(0, limit)
    .map((file) => file.slice("apps/web".length));
}
