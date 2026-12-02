import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useMessages, type Msg } from "gt-react";
import { PauseIcon } from "lucide-react";
import { useState } from "react";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";

import {
  botClickCommand,
  botStandingQuery,
  clickResult,
  type BotStanding,
} from "../activity/peepsApi";
import { plainText } from "../activity/plainText";
import type { PeepsBot } from "../bots/botState";
import { summaryOf } from "./botPause";
import { PERMISSION_COPY as COPY } from "./permissionCopy";

const pausedWords = (pause: NonNullable<BotStanding["pause"]>) =>
  pause.reason === "limit"
    ? COPY.pausedLimit(pause.count ?? 0)
    : pause.reason === "all"
      ? COPY.pausedAll
      : COPY.pausedOwner;

/** On top of a bot's page while it is paused, and after Resume what could not be switched on. */
export function BotPausedNotice({ bot }: { readonly bot: PeepsBot }) {
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  return connected ? <Notice bot={bot} /> : null;
}

function Notice({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const query = botStandingQuery({
    environmentId: bot.environmentId,
    input: { projectId: bot.projectId },
  });
  const answer = AsyncResult.getOrElse(useAtomValue(query), () => null);
  const refresh = useAtomRefresh(query);
  const refreshSummary = useAtomRefresh(summaryOf(bot.environmentId));
  const click = useAtomCommand(botClickCommand, { reportFailure: false });
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  if (answer?.state !== "ready") return null;
  const { pause, schedules, turns } = answer;
  if (pause === null && schedules.length === 0) return null;

  const resume = async () => {
    setBusy(true);
    setProblem(null);
    const result = clickResult(
      await click({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, click: "resume" },
      }),
    );
    setBusy(false);
    refresh();
    refreshSummary();
    if (result !== "ok") setProblem(result === "denied" ? COPY.denied : COPY.failed);
  };
  const most = turns.from.find((entry) => entry.name !== null);

  return (
    <div className="max-h-60 shrink-0 space-y-2 overflow-y-auto border-b p-2">
      <Alert role="status" variant="warning" size="compact">
        <PauseIcon />
        <AlertDescription>
          <div className="space-y-1 break-words">
            {pause === null ? (
              <p>{m(COPY.stillOff)}</p>
            ) : (
              <p>
                {m(pause.state === "resuming" ? COPY.resuming : pausedWords(pause))}{" "}
                {m(COPY.stillAnswers)}
                {pause.reason === "limit" && most?.name ? (
                  <> {m(COPY.most(plainText(most.name), most.count))}</>
                ) : null}
              </p>
            )}
            {schedules.length === 0 ? null : (
              <ScheduleList
                bot={bot}
                paused={pause !== null}
                schedules={schedules}
                canOperate={canOperate}
                onChanged={refresh}
              />
            )}
            {problem === null ? null : (
              <p role="alert" className="text-destructive-foreground">
                {m(problem)}
              </p>
            )}
          </div>
        </AlertDescription>
        {pause === null ? null : (
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !canOperate}
              onClick={() => void resume()}
            >
              {m(busy ? COPY.resuming : COPY.resume)}
            </Button>
          </AlertAction>
        )}
      </Alert>
    </div>
  );
}

function ScheduleList({
  bot,
  paused,
  schedules,
  canOperate,
  onChanged,
}: {
  readonly bot: PeepsBot;
  readonly paused: boolean;
  readonly schedules: BotStanding["schedules"];
  readonly canOperate: boolean;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const click = useAtomCommand(botClickCommand, { reportFailure: false });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { reportFailure: true });
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: true,
  });
  const [busy, setBusy] = useState(false);
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
    onChanged();
  };
  const leave = (taskId: string) =>
    click({
      environmentId: bot.environmentId,
      input: { projectId: bot.projectId, click: "leave-off", taskId },
    });
  return (
    <>
      {paused ? <p>{m(COPY.off(schedules.length))}</p> : null}
      <ul className="space-y-1">
        {schedules.map((entry) => (
          <li key={entry.taskId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 flex-1 truncate">
              {plainText(entry.title)}
              {entry.missed ? ` · ${m(COPY.missed)}` : null}
              {entry.was === "new" ? (
                <span className="block whitespace-normal">{m(COPY.newOne)}</span>
              ) : null}
            </span>
            {paused ? null : (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !canOperate}
                onClick={() =>
                  void act(() =>
                    entry.missed
                      ? runNow({
                          environmentId: bot.environmentId,
                          input: { id: entry.taskId as never },
                        })
                      : setEnabled({
                          environmentId: bot.environmentId,
                          input: { id: entry.taskId as never, enabled: true },
                        }),
                  )
                }
              >
                {m(entry.missed ? COPY.runNow : COPY.switchOn)}
              </Button>
            )}
            {paused && entry.was === "new" ? null : (
              <Button
                size="xs"
                variant="ghost"
                aria-label={m(COPY.leaveOffNamed(entry.title))}
                disabled={busy || !canOperate}
                onClick={() => void act(() => leave(entry.taskId))}
              >
                {m(COPY.leaveOff)}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
