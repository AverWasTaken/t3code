import { useAtomValue } from "@effect/atom-react";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ModelSelection, ScheduledTask, ThreadId } from "@t3tools/contracts";
import { T, msg, useLocale, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { ScheduledRelativeLabel } from "~/components/settings/ScheduledTasksSettings";
import { scheduleLabel } from "~/components/settings/scheduledTasksSettings.logic";

import { BotReminderField } from "./BotReminderField";
import { BotTaskList } from "./BotTaskList";
import { BotWebAddressPanel } from "./BotWebAddressPanel";
import { BotPanelSection } from "./BotPanelSection";
import { useBotThreads, type PeepsBot } from "./botState";
import { ScheduleTrust, useTrustSaved } from "./ScheduleTrust";
import {
  ALL_DAYS,
  DEFAULT_BOT_SCHEDULE,
  botScheduleUpsert,
  draftFromSchedule,
  isValidScheduleTime,
  unattendedRuntimeMode,
  type BotScheduleDraft,
} from "./botSchedule";
import { botTasks } from "./botTasks";
import { useBotPause } from "../permissions/botPause";
import { findBotTemplate } from "./botTemplates";
import { defaultBotModel } from "./createBot";

const BOT_SCHEDULE_COPY = {
  heading: msg("Regular schedule"),
  intro: msg("Have the bot repeat a job on its own. Each run starts a new thread."),
  promptLabel: msg("What should it do each time?"),
  promptPlaceholder: msg(
    "For example: check my open pull requests and list the ones that need me.",
  ),
  when: msg("When"),
  onDays: msg({ context: "schedule kind: some weekdays at a time" })`On days`,
  everyHours: msg({ context: "schedule kind: repeat every N hours" })`Every few hours`,
  timeLabel: msg({ context: "schedule: the time of day it runs" })`Time`,
  at: msg({ context: "schedule: weekdays at a time of day" })`at`,
  hours: msg({ context: "schedule: every N hours" })`hours`,
  clock: (machine: string, zone: string) => msg`Times use ${{ machine }}'s clock (${{ zone }}).`,
  clockNoZone: (machine: string) => msg`Times use ${{ machine }}'s clock.`,
  whileOpen: msg("Runs while Peeps is open on this computer, or any time on a server."),
  autoMode: msg("When it runs on its own, it decides what is safe and asks only when unsure."),
  downgraded: msg(
    "This model can't decide on its own, so scheduled runs may stop and wait for you to approve changes.",
  ),
  save: msg("Save schedule"),
  saving: msg("Saving…"),
  runNow: msg("Run now"),
  resumeFirst: msg("The bot is paused. Press Resume first."),
  remove: msg("Remove"),
  stateOn: msg({ context: "regular schedule state" })`On`,
  stateOff: msg({ context: "regular schedule state" })`Off`,
  enabled: msg({ context: "schedule switch label" })`On`,
  lastFailed: msg("Last run failed."),
  paused: msg("Paused"),
  failed: msg("Could not update the schedule."),
  invalidTime: msg("Enter a time like 09:00."),
  missingPrompt: msg("Tell the bot what to do."),
} as const;

const draftOrDefault = (task: ScheduledTask | null): BotScheduleDraft =>
  (task ? draftFromSchedule(task.schedule) : null) ?? DEFAULT_BOT_SCHEDULE;

/** Reminders and what the bot set up itself, one repeating schedule, and the bot's web address. */
export function BotSchedulePanel({
  bot,
  machineLabel,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly machineLabel: string;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  const threads = useBotThreads(bot);
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: bot.environmentId, input: {} }),
    m,
  );
  const loaded = tasksQuery.data !== null;
  const template = findBotTemplate(bot.file.template);
  // Folded until it is used or opened by hand.
  const [scheduleOpen, setScheduleOpen] = useState<boolean | null>(null);
  const timeZone = tasksQuery.data?.timeZone;
  const { schedule, webAddress, others } = botTasks(
    tasksQuery.data?.tasks ?? [],
    bot,
    new Set(threads.map((thread) => thread.id)),
  );
  // A deleted chat cannot take a reminder; without one, each reminder starts a thread.
  const chatThreadId =
    threads.find((thread) => thread.id === bot.file.mainThreadId && thread.archivedAt === null)
      ?.id ?? null;
  return (
    <div className="space-y-3">
      <section className="space-y-4">
        <BotReminderField
          bot={bot}
          chatThreadId={chatThreadId}
          machineLabel={machineLabel}
          machineTimeZone={timeZone}
          connected={connected}
        />
        <BotTaskList
          bot={bot}
          tasks={loaded ? others : null}
          machineTimeZone={timeZone}
          connected={connected}
        />
      </section>
      <BotPanelSection
        title={m(BOT_SCHEDULE_COPY.heading)}
        status={
          !loaded
            ? undefined
            : m(schedule?.enabled === true ? BOT_SCHEDULE_COPY.stateOn : BOT_SCHEDULE_COPY.stateOff)
        }
        open={scheduleOpen ?? (schedule !== null || (template?.schedulePrompt ?? null) !== null)}
        onOpenChange={setScheduleOpen}
      >
        <p className="text-xs text-muted-foreground">{m(BOT_SCHEDULE_COPY.intro)}</p>
        <ScheduleEditor
          // A different task (or the first save) starts the form over from the saved values.
          key={schedule?.id ?? "new"}
          bot={bot}
          task={schedule}
          timeZone={timeZone}
          machineLabel={machineLabel}
          connected={connected}
        />
      </BotPanelSection>
      <BotWebAddressPanel
        bot={bot}
        task={webAddress}
        connected={connected}
        loaded={loaded}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}

function TaskStatusLine({
  task,
  timeZone,
}: {
  readonly task: ScheduledTask;
  readonly timeZone: string | undefined;
}) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <span className="block text-xs text-muted-foreground">
      {scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt, m)}
      {" · "}
      {task.enabled ? (
        task.nextRunAt === null ? null : (
          <T>
            Next run <ScheduledRelativeLabel value={task.nextRunAt} />
          </T>
        )
      ) : (
        m(BOT_SCHEDULE_COPY.paused)
      )}
      {task.lastRunStatus === "failed" ? (
        <span className="block text-destructive-foreground">{m(BOT_SCHEDULE_COPY.lastFailed)}</span>
      ) : null}
    </span>
  );
}

function ScheduleEditor({
  bot,
  task,
  timeZone,
  machineLabel,
  connected,
}: {
  readonly bot: PeepsBot;
  readonly connected: boolean;
  readonly task: ScheduledTask | null;
  readonly timeZone: string | undefined;
  readonly machineLabel: string;
}) {
  const m = useMessages();
  const locale = useLocale();
  const ids = useId();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(bot.environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { reportFailure: false });
  const trustSaved = useTrustSaved(bot);
  const paused = useBotPause(bot) !== null;

  const [prompt, setPrompt] = useState(
    () => task?.prompt ?? findBotTemplate(bot.file.template)?.schedulePrompt ?? "",
  );
  const [draft, setDraft] = useState<BotScheduleDraft>(() => draftOrDefault(task));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const model: ModelSelection | null =
    bot.file.model ?? task?.modelSelection ?? defaultBotModel(bot.environmentId);
  const supported = providers.find(
    (provider) => provider.instanceId === model?.instanceId,
  )?.supportedRuntimeModes;
  const runtime = unattendedRuntimeMode(supported);
  const zone = scheduleTimeZoneLabel(timeZone, task?.nextRunAt ?? null);
  const weekdayNames = ALL_DAYS.map((day) =>
    // 2023-01-01 was a Sunday, so day n of that week has weekday index n.
    new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
      Date.UTC(2023, 0, 1 + day),
    ),
  );
  const validTime = draft.kind !== "days" || isValidScheduleTime(draft.time);
  const canSave = canOperate && !busy && model !== null;
  const missingPrompt = prompt.trim().length === 0;
  // Only after a try to save: an empty form is not a mistake yet.
  const [triedEmpty, setTriedEmpty] = useState(false);
  const promptProblem = triedEmpty && missingPrompt;

  const run = async <A, E>(action: () => Promise<AtomCommandResult<A, E>>) => {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setError(thrownErrorMessage(failure, m) ?? m(BOT_SCHEDULE_COPY.failed));
      return null;
    }
    return result.value;
  };

  const save = () => {
    if (!canSave || model === null) return;
    if (missingPrompt || !validTime) {
      setTriedEmpty(missingPrompt);
      document.getElementById(missingPrompt ? `${ids}-prompt` : `${ids}-time`)?.focus();
      return;
    }
    const input = botScheduleUpsert({
      existing: task === null ? null : { id: task.id, title: task.title },
      botName: bot.file.name,
      projectId: bot.projectId,
      prompt,
      enabled: task?.enabled ?? true,
      draft,
      model,
      runtimeMode: runtime.mode,
    });
    void run(() => upsert({ environmentId: bot.environmentId, input })).then((saved) =>
      saved === null ? undefined : trustSaved(input, saved.task),
    );
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-prompt`}>{m(BOT_SCHEDULE_COPY.promptLabel)}</Label>
        <Textarea
          id={`${ids}-prompt`}
          rows={3}
          value={prompt}
          placeholder={m(BOT_SCHEDULE_COPY.promptPlaceholder)}
          aria-invalid={promptProblem}
          aria-describedby={promptProblem ? `${ids}-prompt-problem` : undefined}
          onChange={(event) => setPrompt(event.target.value)}
        />
        {promptProblem ? (
          <p
            id={`${ids}-prompt-problem`}
            role="alert"
            className="text-xs text-destructive-foreground"
          >
            {m(BOT_SCHEDULE_COPY.missingPrompt)}
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label id={`${ids}-when`} render={<span />}>
          {m(BOT_SCHEDULE_COPY.when)}
        </Label>
        <ToggleGroup
          aria-labelledby={`${ids}-when`}
          className="w-full *:flex-1"
          value={[draft.kind]}
          onValueChange={(value) => {
            const kind = value[0];
            if (kind === "days" && draft.kind !== "days") setDraft(DEFAULT_BOT_SCHEDULE);
            if (kind === "hours" && draft.kind !== "hours")
              setDraft({ kind: "hours", everyHours: 4 });
          }}
        >
          <Toggle value="days">{m(BOT_SCHEDULE_COPY.onDays)}</Toggle>
          <Toggle value="hours">{m(BOT_SCHEDULE_COPY.everyHours)}</Toggle>
        </ToggleGroup>
        {draft.kind === "days" ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <ToggleGroup
              multiple
              size="compact"
              className="w-full *:min-w-0 *:flex-1"
              value={draft.weekdays.map(String)}
              onValueChange={(value) =>
                setDraft({ ...draft, weekdays: value.map(Number).toSorted((a, b) => a - b) })
              }
            >
              {ALL_DAYS.map((day) => (
                <Toggle key={day} value={String(day)} aria-label={weekdayNames[day]}>
                  {weekdayNames[day]}
                </Toggle>
              ))}
            </ToggleGroup>
            <span className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{m(BOT_SCHEDULE_COPY.at)}</span>
              <Input
                id={`${ids}-time`}
                type="time"
                size="sm"
                aria-label={m(BOT_SCHEDULE_COPY.timeLabel)}
                className="w-32"
                value={draft.time}
                aria-invalid={!validTime}
                onChange={(event) => setDraft({ ...draft, time: event.target.value })}
              />
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              size="sm"
              className="w-20"
              min={1}
              max={168}
              value={String(draft.everyHours)}
              onChange={(event) =>
                setDraft({ kind: "hours", everyHours: Number(event.target.value) || 1 })
              }
            />
            <span className="text-xs text-muted-foreground">{m(BOT_SCHEDULE_COPY.hours)}</span>
          </div>
        )}
        {!validTime ? (
          <p className="text-xs text-destructive-foreground">{m(BOT_SCHEDULE_COPY.invalidTime)}</p>
        ) : null}
      </div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>
          {zone === undefined
            ? m(BOT_SCHEDULE_COPY.clockNoZone(machineLabel))
            : m(BOT_SCHEDULE_COPY.clock(machineLabel, zone))}
        </li>
        <li>{m(BOT_SCHEDULE_COPY.whileOpen)}</li>
        <li className={cn(runtime.downgraded && "text-warning-foreground")}>
          {runtime.downgraded ? m(BOT_SCHEDULE_COPY.downgraded) : m(BOT_SCHEDULE_COPY.autoMode)}
        </li>
      </ul>
      {task === null ? null : (
        <div className="flex items-start gap-3 rounded-lg border bg-card px-3 py-2">
          <div className="min-w-0 flex-1">
            <TaskStatusLine task={task} timeZone={timeZone} />
          </div>
          <label className="flex shrink-0 items-center gap-2 text-xs">
            <Switch
              checked={task.enabled}
              disabled={busy || !canOperate}
              onCheckedChange={(enabled) =>
                void run(() =>
                  setEnabled({
                    environmentId: bot.environmentId,
                    input: { id: task.id, enabled },
                  }),
                )
              }
            />
            {m(BOT_SCHEDULE_COPY.enabled)}
          </label>
        </div>
      )}
      {task === null || !connected ? null : <ScheduleTrust bot={bot} task={task} />}
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!canSave} onClick={save}>
          {busy ? m(BOT_SCHEDULE_COPY.saving) : m(BOT_SCHEDULE_COPY.save)}
        </Button>
        {task === null ? null : (
          <>
            <Button
              size="sm"
              variant="outline"
              // Peeps can't tell it from an agent's "run now", so it would be stopped.
              disabled={busy || !canOperate || paused}
              title={paused ? m(BOT_SCHEDULE_COPY.resumeFirst) : undefined}
              onClick={() =>
                void run(() => runNow({ environmentId: bot.environmentId, input: { id: task.id } }))
              }
            >
              {m(BOT_SCHEDULE_COPY.runNow)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ms-auto"
              disabled={busy || !canOperate}
              onClick={() =>
                void run(() => remove({ environmentId: bot.environmentId, input: { id: task.id } }))
              }
            >
              {m(BOT_SCHEDULE_COPY.remove)}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
