#!/usr/bin/env node
// Fails when one of the Peeps one-line hooks in upstream files has gone missing (a merge can drop
// one silently: the app still builds, but bots vanish from the sidebar). Run by the merge gate and
// the PR check. Usage: node peeps/scripts/check-hooks.ts [--root <dir>]. Churn below is Nov 2026.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export type Hook = {
  readonly file: string;
  readonly line: string;
  readonly why: string;
};

export const HOOKS: readonly Hook[] = [
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: 'import { PeepsBotsSection, usePeepsVisibleThreadShells } from "./peeps/PeepsBotsSection";',
    why: "imports the Bots section and the thread filter (import lines changed on 1 day in Nov)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "<PeepsBotsSection />",
    why: "renders the Bots section between SidebarChromeHeader and SidebarContent (2 days in Nov)",
  },
  {
    file: "apps/web/src/components/Sidebar.tsx",
    line: "const threads = usePeepsVisibleThreadShells(useQuietThreadShells());",
    why: "keeps bot threads out of the normal thread list (0 days in Nov)",
  },
  {
    file: "apps/web/src/hooks/useSidebarProjectGroups.ts",
    line: 'import { usePeepsVisibleProjects } from "../components/peeps/PeepsBotsSection";',
    why: "imports the project filter (file changed on 1 day in Nov)",
  },
  {
    file: "apps/web/src/hooks/useSidebarProjectGroups.ts",
    line: "const projects = usePeepsVisibleProjects(useProjects());",
    why: "keeps bot folders out of the normal project list (0 days in Nov)",
  },
  {
    file: "apps/web/src/components/sidebar/mainAppLocation.ts",
    line: 'pathname === "/bots" ||',
    why: "makes /bots a sidebar utility page, like /workflows (6 days in Nov for the function)",
  },
];

export function missingHooks(root: string): Hook[] {
  return HOOKS.filter((hook) => {
    const file = NodePath.join(root, hook.file);
    if (!NodeFS.existsSync(file)) return true;
    return !NodeFS.readFileSync(file, "utf8").includes(hook.line);
  });
}

const isMain =
  process.argv[1] !== undefined &&
  NodePath.resolve(process.argv[1]) === NodeURL.fileURLToPath(import.meta.url);
if (isMain) {
  const rootFlag = process.argv.indexOf("--root");
  const root =
    rootFlag >= 0 && process.argv[rootFlag + 1]
      ? NodePath.resolve(process.argv[rootFlag + 1]!)
      : NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..", "..");
  const missing = missingHooks(root);
  if (missing.length === 0) {
    console.log(`peeps hooks: all ${HOOKS.length} present`);
  } else {
    console.error(`peeps hooks: ${missing.length} of ${HOOKS.length} missing`);
    for (const hook of missing) console.error(`  ${hook.file}: ${hook.line}\n    (${hook.why})`);
    console.error("Put each line back where peeps/docs/bots.md says, then rerun this check.");
    process.exitCode = 1;
  }
}
