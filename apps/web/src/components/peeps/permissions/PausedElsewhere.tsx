import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages, type Msg } from "gt-react";
import { useState } from "react";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";

import { botClickCommand, clickResult } from "../activity/peepsApi";
import { plainText } from "../activity/plainText";
import { summaryOf } from "./botPause";
import { PERMISSION_COPY as COPY } from "./permissionCopy";

/** Paused bots without a page here, moved or without their bot.json: nothing else has a Resume. */
export function PausedElsewhere({
  environmentId,
  shown,
}: {
  readonly environmentId: EnvironmentId;
  /** Projects of the bots that have a page. */
  readonly shown: ReadonlySet<string>;
}) {
  const m = useMessages();
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const query = summaryOf(environmentId);
  const answer = AsyncResult.getOrElse(useAtomValue(query), () => null);
  const refresh = useAtomRefresh(query);
  const click = useAtomCommand(botClickCommand, { reportFailure: false });
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  const elsewhere =
    connected && answer?.state === "ready"
      ? answer.bots.filter((bot) => bot.paused !== null && !shown.has(bot.projectId))
      : [];
  if (elsewhere.length === 0) return null;

  const resume = async (projectId: string) => {
    setBusy(true);
    setProblem(null);
    const result = clickResult(
      await click({
        environmentId,
        input: { projectId: ProjectId.make(projectId), click: "resume" },
      }),
    );
    setBusy(false);
    refresh();
    if (result !== "ok") setProblem(result === "denied" ? COPY.denied : COPY.failed);
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{m(COPY.elsewhere)}</p>
      <ul className="divide-y rounded-lg border bg-card">
        {elsewhere.map((bot) => (
          <li key={bot.projectId} className="flex items-center gap-2 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 break-words">{plainText(bot.title)}</span>
            <Button
              size="xs"
              variant="outline"
              aria-label={m(COPY.resumeNamed(plainText(bot.title)))}
              disabled={busy || !canOperate}
              onClick={() => void resume(bot.projectId)}
            >
              {m(COPY.resume)}
            </Button>
          </li>
        ))}
      </ul>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {m(problem)}
        </p>
      )}
    </div>
  );
}
