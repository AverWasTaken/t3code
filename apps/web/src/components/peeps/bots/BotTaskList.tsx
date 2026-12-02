import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScheduledTask } from "@t3tools/contracts";
import { T, msg, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";
import { ScheduledRelativeLabel } from "~/components/settings/ScheduledTasksSettings";
import { scheduleLabel } from "~/components/settings/scheduledTasksSettings.logic";

import { momentText } from "../when/whenText";
import { viewerTimeZone } from "../when/zoneTime";
import { useBotModeLabel } from "./BotModeSelect";
import type { PeepsBot } from "./botState";
import { ScheduleTrust } from "./ScheduleTrust";
import { CAREFUL_MODE, setByBot, taskState, webRunsAlone } from "./botTasks";

const TASK_LIST_COPY = {
  heading: msg("Coming up"),
  none: (bot: string) => msg`Nothing yet. You can also ask ${{ bot }} in the chat.`,
  loading: msg("Loading…"),
  unknown: msg("This machine is offline, so reminders can't be shown."),
  offline: msg("This machine is offline. This is the last known list and can't be changed now."),
  byBot: (bot: string) => msg`Set by ${{ bot }}`,
  webhook: msg("When its web address is called"),
  asksFirst: msg("Runs in Careful mode."),
  runsIn: (mode: string) => msg`Runs in ${{ mode }} mode.`,
  runsInChat: msg("Runs in a chat, with that chat's permissions."),
  paused: msg("Paused"),
  running: msg("Starting now"),
  sent: msg("Started. Leaves this list when the bot is done."),
  due: msg("Due now"),
  dueOffline: msg("Due. Runs when the machine is back."),
  failed: msg("Failed."),
  lastFailed: msg("Last run failed."),
  cancel: msg({ context: "button that deletes a reminder" })`Cancel`,
  cancelNamed: (title: string) => msg`Cancel “${{ title }}”`,
  confirm: msg({ context: "confirm deleting a reminder" })`Yes, cancel it`,
  keep: msg({ context: "keep a reminder instead of deleting it" })`Keep`,
  cancelFailed: msg("Could not cancel it."),
} as const;

const DAY_MS = 24 * 60 * 60_000;

/** Reminders, and everything the bot set up itself, with a way to cancel each. */
export function BotTaskList({
  bot,
  tasks,
  machineTimeZone,
  connected,
}: {
  readonly bot: PeepsBot;
  /** null while the list has not been read. */
  readonly tasks: readonly ScheduledTask[] | null;
  readonly machineTimeZone: string | undefined;
  readonly connected: boolean;
}) {
  const m = useMessages();
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">{m(TASK_LIST_COPY.heading)}</h3>
      {!connected && tasks !== null ? (
        <p className="text-xs text-muted-foreground">{m(TASK_LIST_COPY.offline)}</p>
      ) : null}
      {tasks === null ? (
        <p className="text-xs text-muted-foreground" role="status">
          {m(connected ? TASK_LIST_COPY.loading : TASK_LIST_COPY.unknown)}
        </p>
      ) : tasks.length === 0 ? (
        <p className="text-xs text-muted-foreground">{m(TASK_LIST_COPY.none(bot.file.name))}</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {tasks.map((task) => (
            <TaskRow
              key={task.id}
              bot={bot}
              task={task}
              machineTimeZone={machineTimeZone}
              connected={connected}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function TaskRow({
  bot,
  task,
  machineTimeZone,
  connected,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask;
  readonly machineTimeZone: string | undefined;
  readonly connected: boolean;
}) {
  const m = useMessages();
  const locale = useLocale();
  const modeLabel = useBotModeLabel();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00.000Z`);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canOperate = useAtomValue(
    serverEnvironment.deleteScheduledTask.permissionAtom(bot.environmentId),
  );
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const state = taskState(task, now);
  const cancel = async () => {
    setBusy(true);
    setError(null);
    const result = await remove({ environmentId: bot.environmentId, input: { id: task.id } });
    setBusy(false);
    setConfirming(false);
    if (result._tag === "Failure") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(TASK_LIST_COPY.cancelFailed),
      );
    }
  };

  const moment = (iso: string) =>
    momentText(Date.parse(iso), { timeZone: viewerTimeZone(), timestampFormat, locale, now });
  const repeats = task.schedule.type === "interval" || task.schedule.type === "fixed_time";
  const webhook = task.schedule.type === "webhook";
  return (
    <li className="space-y-1 px-3 py-2 text-xs">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="line-clamp-2 break-words text-sm">{task.title}</p>
          {webhook ? (
            <p className="text-muted-foreground">
              {m(TASK_LIST_COPY.webhook)}.{" "}
              <span className={webRunsAlone(task) ? undefined : "text-warning-foreground"}>
                {!webRunsAlone(task)
                  ? m(TASK_LIST_COPY.runsInChat)
                  : task.runtimeMode === CAREFUL_MODE
                    ? m(TASK_LIST_COPY.asksFirst)
                    : m(TASK_LIST_COPY.runsIn(modeLabel(task.runtimeMode)))}
              </span>
            </p>
          ) : null}
          {repeats ? (
            <p className="text-muted-foreground">
              {scheduleLabel(
                task.schedule,
                timestampFormat,
                machineTimeZone,
                task.nextRunAt,
                m,
                locale,
              )}
            </p>
          ) : null}
          {state === "scheduled" && task.nextRunAt !== null ? (
            <p className="text-muted-foreground">
              {repeats ? <T>Next: </T> : null}
              {moment(task.nextRunAt)}
              {/* T3 rounds days up, so tomorrow would read "in 2d"; the date says it better. */}
              {Date.parse(task.nextRunAt) - now < DAY_MS ? (
                <>
                  {" · "}
                  <ScheduledRelativeLabel value={task.nextRunAt} />
                </>
              ) : null}
            </p>
          ) : null}
          {state === "paused" ? (
            <p className="text-muted-foreground">{m(TASK_LIST_COPY.paused)}</p>
          ) : null}
          {state === "blocked" ? (
            <p className="text-warning-foreground">{task.blockedByPolicy}</p>
          ) : null}
          {state === "running" ? <p>{m(TASK_LIST_COPY.running)}</p> : null}
          {state === "sent" ? (
            <p className="text-muted-foreground">{m(TASK_LIST_COPY.sent)}</p>
          ) : null}
          {state === "due" ? (
            <p>{m(connected ? TASK_LIST_COPY.due : TASK_LIST_COPY.dueOffline)}</p>
          ) : null}
          {task.lastRunStatus === "failed" ? (
            <p className="break-words text-destructive-foreground">
              {m(state === "failed" ? TASK_LIST_COPY.failed : TASK_LIST_COPY.lastFailed)}
              {task.lastRunError === null ? null : ` ${task.lastRunError}`}
            </p>
          ) : null}
          {setByBot(task) ? (
            <p className="text-muted-foreground">{m(TASK_LIST_COPY.byBot(bot.file.name))}</p>
          ) : null}
        </div>
        {confirming ? null : (
          <Button
            size="xs"
            variant="ghost"
            disabled={!connected || !canOperate || busy}
            aria-label={m(TASK_LIST_COPY.cancelNamed(task.title))}
            onClick={() => setConfirming(true)}
          >
            {m(TASK_LIST_COPY.cancel)}
          </Button>
        )}
      </div>
      {confirming ? (
        <div className="flex items-center justify-end gap-1.5">
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            {m(TASK_LIST_COPY.keep)}
          </Button>
          <Button
            size="xs"
            variant="destructive"
            disabled={busy || !connected}
            onClick={() => void cancel()}
          >
            {m(TASK_LIST_COPY.confirm)}
          </Button>
        </div>
      ) : null}
      {connected ? <ScheduleTrust bot={bot} task={task} /> : null}
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      )}
    </li>
  );
}
