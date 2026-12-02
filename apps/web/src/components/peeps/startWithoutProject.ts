import type { AnyRouter } from "@tanstack/react-router";

import { openCommandPalette } from "~/commandPaletteBus";
import { readProjects } from "~/state/entities";

import { readPeepsVisibleProjects } from "./bots/botProjects";

/**
 * "New thread" with no project to put it in, such as bots only. The project picker would be empty,
 * so this goes to the start page (add a project, or start without one), or straight to adding a
 * project when that page is already open. False when there are projects to pick from.
 */
export function startWithoutProject(router: AnyRouter): boolean {
  if (readPeepsVisibleProjects(readProjects()).length > 0) return false;
  if (router.state.location.pathname === "/") openCommandPalette({ open: "add-project" });
  else void router.navigate({ to: "/" });
  return true;
}
