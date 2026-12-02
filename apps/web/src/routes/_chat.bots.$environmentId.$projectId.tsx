import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { BotPage } from "../components/peeps/BotPage";

export const Route = createFileRoute("/_chat/bots/$environmentId/$projectId")({
  component: BotRoute,
});

function BotRoute() {
  const params = Route.useParams();
  return (
    <BotPage
      key={`${params.environmentId}:${params.projectId}`}
      environmentId={params.environmentId as EnvironmentId}
      projectId={params.projectId as ProjectId}
    />
  );
}
