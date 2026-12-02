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
import { BotAdvanced } from "../bots/BotPanelSection";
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
    <Alert role="group" variant="warning" size="compact" controlAlignment="first-line">
      <PauseIcon />
      <AlertDescription>
        <div className="min-w-0 break-words">
          <p role="status">
            {pause === null ? (
              m(COPY.stillOff)
            ) : (
              <>
                {m(pause.state === "resuming" ? COPY.resuming : pausedWords(pause))}{" "}
                {m(COPY.stillAnswers)}
                {pause.reason === "limit" && most?.name ? (
                  <> {m(COPY.most(plainText(most.name), most.count))}</>
                ) : null}
              </>
            )}
          </p>
          {schedules.length === 0 ? null : pause === null ? (
            <ScheduleList
              bot={bot}
              paused={false}
              schedules={schedules}
              canOperate={canOperate}
              onChanged={refresh}
            />
          ) : (
            <BotAdvanced label={m(COPY.off(schedules.length))}>
              <ScheduleList
                bot={bot}
                paused
                schedules={schedules}
                canOperate={canOperate}
                onChanged={refresh}
              />
            </BotAdvanced>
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
  const keepOff = (taskId: string, off: boolean) =>
    click({
      environmentId: bot.environmentId,
      input: { projectId: bot.projectId, click: "leave-off", taskId, off },
    });
  return (
    <ul className="max-h-48 space-y-1 overflow-y-auto">
      {schedules.map((entry) => {
        const title = plainText(entry.title);
        return (
          <li key={entry.taskId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 flex-1 basis-40 break-words">
              {title}
              {entry.missed ? <span className="block">{m(COPY.missed)}</span> : null}
              {entry.was === "new" ? <span className="block">{m(COPY.newOne)}</span> : null}
              {entry.was === "left" ? <span className="block">{m(COPY.staysOff)}</span> : null}
            </span>
            {paused ? (
              entry.was === "new" ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={m(
                    entry.was === "left" ? COPY.undoNamed(title) : COPY.keepOffNamed(title),
                  )}
                  disabled={busy || !canOperate}
                  onClick={() => void act(() => keepOff(entry.taskId, entry.was !== "left"))}
                >
                  {m(entry.was === "left" ? COPY.undo : COPY.keepOff)}
                </Button>
              )
            ) : (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={m(entry.missed ? COPY.runNowNamed(title) : COPY.switchOnNamed(title))}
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
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={m(COPY.leaveOffNamed(title))}
                  disabled={busy || !canOperate}
                  onClick={() => void act(() => keepOff(entry.taskId, true))}
                >
                  {m(COPY.leaveOff)}
                </Button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
