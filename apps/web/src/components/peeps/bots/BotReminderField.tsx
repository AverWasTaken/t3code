import { useAtomValue } from "@effect/atom-react";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { RuntimeMode, ThreadId } from "@t3tools/contracts";
import { msg, useLocale, useMessages, type Msg } from "gt-react";
import { useId, useState } from "react";
import { flushSync } from "react-dom";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { randomUUID } from "~/lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { resolveCompatibleRuntimeMode } from "~/components/chat/runtimeModeConfig";
import { scheduleLabel } from "~/components/settings/scheduledTasksSettings.logic";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { parseCron, type CronProblem } from "../when/cron";
import { nextWeeklyAt } from "../when/nextWeekly";
import { parseReminder, type When, type WhenNote, type WhenProblem } from "../when/parseWhen";
import { momentText } from "../when/whenText";
import { isTimeZone, viewerTimeZone, wallTimeAt } from "../when/zoneTime";
import { BotModeSelect } from "./BotModeSelect";
import { BotAdvanced } from "./BotPanelSection";
import { unattendedRuntimeMode } from "./botSchedule";
import type { PeepsBot } from "./botState";
import { useTrustSaved } from "./ScheduleTrust";
import { reminderUpsert, scheduleOfWhen } from "./botTasks";
import { defaultBotModel } from "./createBot";

const REMINDER_COPY = {
  heading: msg("Reminders"),
  label: (bot: string) => msg`What should ${{ bot }} remind you of?`,
  placeholder: msg("Remind me Friday at 9 to call the dentist"),
  tells: (bot: string) => msg`${{ bot }} will remind you:`,
  tellsBare: (bot: string) => msg`${{ bot }} will remind you. Add what it is about, if you like.`,
  does: (bot: string) => msg`${{ bot }} will do this:`,
  everyMinutes: (minutes: number) => msg`Every ${{ minutes }} minutes, counted from now`,
  everyMinute: msg("Every minute, counted from now"),
  everyHours: (hours: number) => msg`Every ${{ hours }} hours, counted from now`,
  everyHour: msg("Every hour, counted from now"),
  machineClock: (machine: string, zone: string) => msg`Uses ${{ machine }}'s clock (${{ zone }}).`,
  machineClockNoZone: (machine: string) => msg`Uses ${{ machine }}'s clock.`,
  alsoYourTime: (time: string) => msg`That is ${{ time }} your time.`,
  yourTime: (time: string) => msg`First one: ${{ time }} your time.`,
  inChat: msg("Arrives in your chat."),
  chatHint: msg("In your chat it has that chat's permissions."),
  inThread: msg("Starts a new thread, under Runs."),
  late: (machine: string) =>
    msg`If Peeps on ${{ machine }} is closed then, it arrives when Peeps opens again.`,
  lateRepeat: (machine: string) => msg`Runs only while Peeps on ${{ machine }} is open.`,
  lateHint: msg("A time of day that is missed by more than 10 minutes is skipped."),
  empty: msg("Say what to remind you of, and when."),
  save: msg("Save reminder"),
  saving: msg("Saving…"),
  changed: msg("The time changed while you typed. Check it, then save."),
  failed: msg("Could not save the reminder."),
  offline: (machine: string) => msg`${{ machine }} is offline. Add reminders when it's back.`,
  advanced: msg({ context: "section with rarely needed settings" })`Advanced`,
  zone: msg("Time zone"),
  zoneHint: msg("One-time reminders only. Repeating ones use the machine's clock."),
  badZone: msg("Unknown time zone. Try one like Europe/Berlin."),
  cron: msg("Cron line"),
  cronHint: msg("Sets the time instead of the text above."),
  where: msg("Where it arrives"),
  whereChat: msg({ context: "a reminder arrives in the bot's chat" })`Your chat`,
  whereThread: msg({ context: "a reminder starts a new thread" })`New thread`,
  mode: msg("How it runs"),
} as const;

const NOTE_COPY: Record<WhenNote, string | Msg> = {
  assumedAm: msg("Read as morning. Add “pm” for evening."),
  assumedPm: msg("Read as afternoon or evening. Add “am” for morning."),
  assumedNine: msg("No time given, so it's 9 in the morning."),
  skipped: msg("Clocks jump forward over that time, so it runs later on the clock."),
  repeated: msg("Clocks go back then, so that time happens twice. It runs the first time."),
  afterMidnight: msg("That is after midnight, so it counts as the next day."),
  otherTime: msg("Left another time in your text alone."),
};

const PROBLEM_COPY: Record<WhenProblem, string | Msg> = {
  noTime: msg("When? Add a time, like “Friday at 9” or “in 20 minutes”."),
  noWhat: msg("What should it be about?"),
  past: msg("That time is already over."),
  badTime: msg("Not a real time. Try 9:30 or 5 pm."),
  badDate: msg("That date doesn't exist."),
  slashDate: msg("A date like 3/4 can mean two days. Write “March 4” or “4 April”."),
  zone: msg("For another time zone, leave it out here and set it under Advanced."),
  unclear: msg("Couldn't read all of that time. Try one time, like “Friday at 9”."),
  tooOften: msg("At most once a minute."),
  tooFar: msg("Too far ahead. The most is 10 years."),
  repeat: msg(
    "Can't repeat like that. Pick days of the week at one time, or every few minutes or hours.",
  ),
};

const CRON_COPY: Record<CronProblem, string | Msg> = {
  shape: msg("A cron line has five parts, like “0 9 * * 1-5”."),
  value: msg("One part of this cron line isn't a real time or day."),
  unsupported: msg(
    "This cron line isn't supported. Use one time on chosen days of the week. For every few minutes or hours, write it in words above.",
  ),
};

const sameWhen = (a: When, b: When) =>
  a.kind === "once" && b.kind === "once"
    ? // "in 20 minutes" moves with the clock.
      Math.abs(a.at - b.at) < 2 * 60_000
    : JSON.stringify(a) === JSON.stringify(b);

const clockNow = () => Date.now();

type Reading =
  | { readonly kind: "empty" }
  | { readonly kind: "problem"; readonly text: string | Msg }
  | {
      readonly kind: "ok";
      readonly when: When;
      readonly what: string;
      readonly remind: boolean;
      readonly notes: readonly WhenNote[];
    };

function readField(text: string, cron: string, timeZone: string, now: number): Reading {
  if (text.trim() === "") return { kind: "empty" };
  if (cron.trim() !== "") {
    const parsed = parseCron(cron);
    if (!parsed.ok) return { kind: "problem", text: CRON_COPY[parsed.problem] };
    const what = text.trim().replace(/^remind me\b(?:\s+(?:to|that|about)\b)?\s*/iu, "");
    return {
      kind: "ok",
      when: parsed.when,
      what,
      remind: /^remind me\b/iu.test(text.trim()),
      notes: [],
    };
  }
  const parsed = parseReminder(text, { now, timeZone });
  if (!parsed.ok) return { kind: "problem", text: PROBLEM_COPY[parsed.problem] };
  return { kind: "ok", ...parsed };
}

/** "Remind me Friday at 9 ..." in plain words; shows what it understood before saving. */
export function BotReminderField({
  bot,
  chatThreadId,
  machineLabel,
  machineTimeZone,
  connected,
}: {
  readonly bot: PeepsBot;
  /** The bot's chat, or null when it has none; then every reminder starts a thread. */
  readonly chatThreadId: ThreadId | null;
  readonly machineLabel: string;
  readonly machineTimeZone: string | undefined;
  readonly connected: boolean;
}) {
  const m = useMessages();
  const locale = useLocale();
  const ids = useId();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00.000Z`);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(bot.environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: false });
  const trustSaved = useTrustSaved(bot);

  const ownZone = viewerTimeZone();
  const [text, setText] = useState("");
  const [zoneText, setZoneText] = useState(ownZone);
  const [cron, setCron] = useState("");
  const [inThread, setInThread] = useState(false);
  const [pickedMode, setPickedMode] = useState<RuntimeMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Stays the same until a save works, so pressing Save again cannot make a second reminder.
  const [requestId, setRequestId] = useState(randomUUID);

  const model = bot.file.model ?? defaultBotModel(bot.environmentId);
  const supported = providers.find(
    (provider) => provider.instanceId === model?.instanceId,
  )?.supportedRuntimeModes;
  const modes = resolveCompatibleRuntimeMode("auto", supported).modes;
  const mode =
    pickedMode !== null && modes.includes(pickedMode)
      ? pickedMode
      : unattendedRuntimeMode(supported).mode;
  const zoneOk = isTimeZone(zoneText);
  const timeZone = zoneOk ? zoneText.trim() : ownZone;
  const reading = readField(text, cron, timeZone, now);
  const startsThread = inThread || chatThreadId === null;
  const canSave = connected && canOperate && model !== null && !busy;
  // Only after a try to save: an empty or half-typed field is not a mistake yet.
  const [tried, setTried] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const problem =
    !tried || reading.kind === "ok"
      ? null
      : reading.kind === "empty"
        ? REMINDER_COPY.empty
        : reading.text;
  const inCron = reading.kind === "problem" && cron.trim() !== "";
  const textProblem = inCron ? null : problem;
  const cronProblem = inCron ? problem : null;

  const save = async () => {
    if (!canSave || model === null) return;
    if (reading.kind !== "ok" || !zoneOk) {
      setTried(reading.kind !== "ok");
      const field = inCron ? "cron" : reading.kind === "ok" ? "zone" : "text";
      // A field in a folded section cannot take the focus.
      if (field !== "text") flushSync(() => setAdvancedOpen(true));
      if (field === "zone") setError(m(REMINDER_COPY.badZone));
      document.getElementById(`${ids}-${field}`)?.focus();
      return;
    }
    setTried(false);
    const savedAt = clockNow();
    const latest = readField(text, cron, timeZone, savedAt);
    // What was on screen is what gets saved.
    if (latest.kind !== "ok" || !sameWhen(latest.when, reading.when)) {
      setError(m(REMINDER_COPY.changed));
      return;
    }
    setBusy(true);
    setError(null);
    const today = wallTimeAt(savedAt, ownZone);
    const input = reminderUpsert({
      requestId,
      projectId: bot.projectId,
      when: latest.when,
      what: latest.what,
      remind: latest.remind,
      setOn: [today.year, today.month, today.day]
        .map((part) => String(part).padStart(2, "0"))
        .join("-"),
      model,
      runtimeMode: mode,
      threadId: startsThread ? null : chatThreadId,
    });
    const result = await upsert({ environmentId: bot.environmentId, input });
    if (result._tag !== "Failure") await trustSaved(input, result.value.task);
    setBusy(false);
    if (result._tag === "Failure") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(REMINDER_COPY.failed));
      return;
    }
    setText("");
    setCron("");
    setError(null);
    setRequestId(randomUUID());
  };

  return (
    <div className="space-y-2.5">
      <h2 className="text-sm font-medium">{m(REMINDER_COPY.heading)}</h2>
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-text`}>{m(REMINDER_COPY.label(bot.file.name))}</Label>
        <Textarea
          id={`${ids}-text`}
          rows={2}
          value={text}
          placeholder={m(REMINDER_COPY.placeholder)}
          aria-invalid={textProblem !== null}
          aria-describedby={`${ids}-reading`}
          onChange={(event) => {
            setText(event.target.value);
            setTried(false);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void save();
          }}
        />
      </div>
      <div id={`${ids}-reading`} aria-live="polite">
        {textProblem !== null ? (
          <p className="text-xs text-destructive-foreground">{m(textProblem)}</p>
        ) : cronProblem === null && reading.kind === "problem" ? (
          <p className="text-xs text-muted-foreground">{m(reading.text)}</p>
        ) : reading.kind === "ok" ? (
          <ReadingCard
            bot={bot}
            reading={reading}
            now={now}
            timeZone={timeZone}
            ownZone={ownZone}
            locale={locale}
            timestampFormat={timestampFormat}
            machineLabel={machineLabel}
            machineTimeZone={machineTimeZone}
            startsThread={startsThread}
          />
        ) : null}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
      {connected ? null : (
        <p className="text-xs text-muted-foreground">{m(REMINDER_COPY.offline(machineLabel))}</p>
      )}
      <Button size="sm" disabled={!canSave} onClick={() => void save()}>
        {busy ? m(REMINDER_COPY.saving) : m(REMINDER_COPY.save)}
      </Button>
      <BotAdvanced
        label={m(REMINDER_COPY.advanced)}
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
      >
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-zone`}>{m(REMINDER_COPY.zone)}</Label>
          <Input
            id={`${ids}-zone`}
            size="sm"
            value={zoneText}
            spellCheck={false}
            aria-invalid={!zoneOk}
            onChange={(event) => {
              setZoneText(event.target.value);
              setError(null);
            }}
          />
          <p className="text-xs text-muted-foreground">
            {zoneOk ? (
              m(REMINDER_COPY.zoneHint)
            ) : (
              <span className="text-destructive-foreground">{m(REMINDER_COPY.badZone)}</span>
            )}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-cron`}>{m(REMINDER_COPY.cron)}</Label>
          <Input
            id={`${ids}-cron`}
            size="sm"
            value={cron}
            spellCheck={false}
            placeholder="0 9 * * 1-5"
            aria-invalid={cronProblem !== null}
            aria-describedby={cronProblem === null ? undefined : `${ids}-cron-problem`}
            onChange={(event) => {
              setCron(event.target.value);
              setTried(false);
            }}
          />
          {cronProblem === null ? null : (
            <p
              id={`${ids}-cron-problem`}
              role="alert"
              className="text-xs text-destructive-foreground"
            >
              {m(cronProblem)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {m(REMINDER_COPY.cronHint)} {m(REMINDER_COPY.lateHint)}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label id={`${ids}-where`} render={<span />}>
            {m(REMINDER_COPY.where)}
          </Label>
          <ToggleGroup
            aria-labelledby={`${ids}-where`}
            value={[startsThread ? "thread" : "chat"]}
            onValueChange={(value) => {
              if (value[0] !== undefined) setInThread(value[0] === "thread");
            }}
          >
            <Toggle value="chat" disabled={chatThreadId === null}>
              {m(REMINDER_COPY.whereChat)}
            </Toggle>
            <Toggle value="thread">{m(REMINDER_COPY.whereThread)}</Toggle>
          </ToggleGroup>
          {startsThread ? null : (
            <p className="text-xs text-muted-foreground">{m(REMINDER_COPY.chatHint)}</p>
          )}
        </div>
        {startsThread ? (
          <div className="space-y-1.5">
            <Label render={<span />}>{m(REMINDER_COPY.mode)}</Label>
            <BotModeSelect value={mode} modes={modes} onChange={setPickedMode} />
          </div>
        ) : null}
      </BotAdvanced>
    </div>
  );
}

function ReadingCard({
  bot,
  reading,
  now,
  timeZone,
  ownZone,
  locale,
  timestampFormat,
  machineLabel,
  machineTimeZone,
  startsThread,
}: {
  readonly bot: PeepsBot;
  readonly reading: Extract<Reading, { kind: "ok" }>;
  readonly now: number;
  readonly timeZone: string;
  readonly ownZone: string;
  readonly locale: string;
  readonly timestampFormat: Parameters<typeof momentText>[1]["timestampFormat"];
  readonly machineLabel: string;
  readonly machineTimeZone: string | undefined;
  readonly startsThread: boolean;
}) {
  const m = useMessages();
  const { when } = reading;
  const moment = (at: number, zone: string) =>
    momentText(at, { timeZone: zone, timestampFormat, locale, now });
  let whenLine: string;
  let clockLine: string | null = null;
  if (when.kind === "once") {
    whenLine = moment(when.at, timeZone);
    if (moment(when.at, ownZone) !== whenLine) {
      clockLine = m(REMINDER_COPY.alsoYourTime(moment(when.at, ownZone)));
    }
  } else if (when.kind === "interval") {
    const minutes = Math.round(when.everyMs / 60_000);
    whenLine =
      minutes % 60 === 0
        ? minutes === 60
          ? m(REMINDER_COPY.everyHour)
          : m(REMINDER_COPY.everyHours(minutes / 60))
        : minutes === 1
          ? m(REMINDER_COPY.everyMinute)
          : m(REMINDER_COPY.everyMinutes(minutes));
  } else {
    const schedule = scheduleOfWhen(when);
    const next = machineTimeZone === undefined ? null : nextWeeklyAt(when, machineTimeZone, now);
    const nextIso = next === null ? null : new Date(next).toISOString();
    whenLine =
      schedule.type === "fixed_time"
        ? scheduleLabel(schedule, timestampFormat, machineTimeZone, nextIso, m, locale)
        : "";
    const zone = scheduleTimeZoneLabel(machineTimeZone, nextIso);
    clockLine =
      zone === undefined
        ? m(REMINDER_COPY.machineClockNoZone(machineLabel))
        : m(REMINDER_COPY.machineClock(machineLabel, zone));
    const elsewhere =
      next !== null &&
      machineTimeZone !== undefined &&
      JSON.stringify(wallTimeAt(next, machineTimeZone)) !==
        JSON.stringify(wallTimeAt(next, ownZone));
    if (elsewhere) clockLine = `${clockLine} ${m(REMINDER_COPY.yourTime(moment(next, ownZone)))}`;
  }
  return (
    <div className="space-y-1.5 rounded-lg border bg-card px-3 py-2 text-xs">
      <p className="text-sm font-medium">{whenLine}</p>
      {reading.what === "" ? (
        <p className="text-muted-foreground">{m(REMINDER_COPY.tellsBare(bot.file.name))}</p>
      ) : (
        <p>
          <span className="text-muted-foreground">
            {m(
              reading.remind
                ? REMINDER_COPY.tells(bot.file.name)
                : REMINDER_COPY.does(bot.file.name),
            )}
          </span>{" "}
          <span className="break-words">{reading.what}</span>
        </p>
      )}
      {reading.notes.map((note) => (
        <p key={note} className="text-warning-foreground">
          {m(NOTE_COPY[note])}
        </p>
      ))}
      <div className="space-y-0.5 text-muted-foreground">
        {clockLine === null ? null : <p>{clockLine}</p>}
        <p>{m(startsThread ? REMINDER_COPY.inThread : REMINDER_COPY.inChat)}</p>
        <p>
          {m(
            when.kind === "once"
              ? REMINDER_COPY.late(machineLabel)
              : REMINDER_COPY.lateRepeat(machineLabel),
          )}
        </p>
      </div>
    </div>
  );
}
