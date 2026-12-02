import { useMessages } from "gt-react";

import {
  buildSidebarProjectSnapshots,
  type SidebarProjectSnapshot,
} from "~/sidebarProjectGrouping";
import { useClientSettings } from "~/hooks/useSettings";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "~/state/environments";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";

import { useBotProjects } from "./bots/botProjects";

/**
 * Folder sidebar only: a folder for each bot's project, so threads the owner or the bot started
 * there stay listed. Empty folders are dropped by the sidebar itself.
 */
export function usePeepsBotFolders(): readonly SidebarProjectSnapshot[] {
  const projects = useBotProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const environments = useEnvironmentIdentities();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const resolve = useMessages();
  const labels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  return buildSidebarProjectSnapshots(
    {
      projects,
      settings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) => labels.get(environmentId) ?? null,
    },
    resolve,
  );
}
