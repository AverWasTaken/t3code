import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { RuntimeMode, ScheduledTask, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages, type Msg } from "gt-react";
import { useId, useState } from "react";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { useQuietThreadShell } from "~/state/entities";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { useEnvironmentQuery } from "~/state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";

import {
  botClickCommand,
  botSchedulesQuery,
  botStandingQuery,
  clickResult,
  type BotStanding,
  type ClickAnswer,
} from "../activity/peepsApi";
import { plainText } from "../activity/plainText";
import { BotAdvanced } from "../bots/BotPanelSection";
import { useBotModeLabel } from "../bots/BotModeSelect";
import { defaultBotModel, offeredMode } from "../bots/createBot";
import type { PeepsBot } from "../bots/botState";
import { stable, termsOfTask } from "../bots/scheduleTerms";
import { useTrustSaved } from "../bots/ScheduleTrust";
import { summaryOf } from "./botPause";
import { schedulesAbove, withMode } from "./lowerSchedule";
import {
  isModeAbove,
  PERMISSION_COPY as COPY,
  PRESET_COPY,
  PRESET_IDS,
  PRESET_MODE,
  type PresetId,
} from "./permissionCopy";

const Note = ({ children, alert }: { readonly children: string; readonly alert?: boolean }) => (
  <p
    role={alert ? "alert" : "status"}
    className={alert ? "text-xs text-warning-foreground" : "text-xs text-muted-foreground"}
  >
    {children}
  </p>
);

/** What a bot may do by itself: three choices, and the rest as text. */
export function BotPermissions({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  const query = botStandingQuery({
    environmentId: bot.environmentId,
    input: { projectId: bot.projectId },
  });
  const answer = AsyncResult.getOrElse(useAtomValue(query), () => null);
  const refresh = useAtomRefresh(query);
  return (
    <section className="space-y-2">
      <Label render={<h3 />}>{m(COPY.heading)}</Label>
      {!connected ? (
        <Note>{m(COPY.offline)}</Note>
      ) : answer === null ? (
        <Note>{m(COPY.loading)}</Note>
      ) : answer.state === "ready" ? (
        <Permissions bot={bot} standing={answer} onChanged={refresh} />
      ) : answer.state === "unavailable" ? (
        <Note alert>{m(COPY.unreadable)}</Note>
      ) : answer.state === "denied" ? (
        <Note>{m(COPY.denied)}</Note>
      ) : answer.state === "older" ? (
        <Note>{m(COPY.older)}</Note>
      ) : null}
    </section>
  );
}

const PROBLEMS: Record<string, Msg | string> = { changed: COPY.changed, denied: COPY.denied };

function Permissions({
  bot,
  standing,
  onChanged,
}: {
  readonly bot: PeepsBot;
  readonly standing: BotStanding;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const click = useAtomCommand(botClickCommand, { reportFailure: false });
  const refreshSummary = useAtomRefresh(summaryOf(bot.environmentId));
  const [picked, setPicked] = useState<PresetId | null>(null);
  const [asked, setAsked] = useState<PresetId | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  const preset = standing.policy?.preset ?? null;
  const noAuto = useNoAuto(bot);

  const pause = async () => {
    setBusy(true);
    setProblem(null);
    const result = clickResult(
      await click({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, click: "pause" },
      }),
    );
    setBusy(false);
    onChanged();
    refreshSummary();
    if (result !== "ok") setProblem(PROBLEMS[result] ?? COPY.failed);
  };

  return (
    <>
      <p className="text-xs text-muted-foreground">{m(COPY.intro)}</p>
      <RadioGroup
        aria-label={m(COPY.heading)}
        value={picked ?? preset ?? ""}
        disabled={!canOperate}
        // Only picked: arrow keys pass over the choice between two others.
        onValueChange={(value) => setPicked(value === preset ? null : (value as PresetId))}
      >
        {PRESET_IDS.map((id) => (
          <label key={id} className="flex cursor-pointer items-start gap-2.5">
            <Radio value={id} className="mt-0.5" />
            <span className="min-w-0">
              <span className="block text-sm">{m(PRESET_COPY[id].name)}</span>
              <span className="block text-xs text-muted-foreground">
                {m(PRESET_COPY[id].words)}
                {id === "normal" && noAuto ? ` ${m(COPY.noAuto)}` : null}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {preset === null ? <Note>{m(COPY.notSet)}</Note> : null}
      {preset === "custom" ? <Note>{m(COPY.custom)}</Note> : null}
      {picked === null ? null : (
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={!canOperate} onClick={() => setAsked(picked)}>
            {m(COPY.choose(m(PRESET_COPY[picked].name)))}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>
            {m(COPY.cancel)}
          </Button>
        </div>
      )}
      {asked === null ? null : (
        <AskPreset
          key={asked}
          bot={bot}
          preset={asked}
          seen={standing.policyAt}
          onDone={(set) => {
            setAsked(null);
            if (set) setPicked(null);
            onChanged();
            refreshSummary();
          }}
        />
      )}
      {standing.pause === null ? (
        <div className="space-y-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canOperate}
            onClick={() => void pause()}
          >
            {m(COPY.pause)}
          </Button>
          <p className="text-xs text-muted-foreground">{m(COPY.pauseHint)}</p>
        </div>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {m(problem)}
        </p>
      )}
      <BotAdvanced label={m(COPY.advanced)}>
        <Turns standing={standing} />
        <AsText bot={bot} standing={standing} canOperate={canOperate} onChanged={onChanged} />
        <p className="text-xs text-muted-foreground">{m(COPY.helpers)}</p>
      </BotAdvanced>
    </>
  );
}

/** The bot's model has no mode in which it decides by itself. */
function useNoAuto(bot: PeepsBot) {
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(bot.environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const model = bot.file.model ?? defaultBotModel(bot.environmentId);
  const supported = providers.find(
    (provider) => provider.instanceId === model?.instanceId,
  )?.supportedRuntimeModes;
  return supported !== undefined && supported.length > 0 && !supported.includes("auto");
}

function Turns({ standing }: { readonly standing: BotStanding }) {
  const m = useMessages();
  const { today, limit, from } = standing.turns;
  return (
    <div className="space-y-1 text-xs">
      <p>{m(COPY.turns(today, limit))}</p>
      <p className="text-muted-foreground">{m(COPY.turnsHint)}</p>
      {from.length === 0 ? null : (
        <ul className="text-muted-foreground">
          {from.map((entry) => (
            <li key={`${entry.source}:${entry.name}`} className="flex gap-2">
              <span className="min-w-0 flex-1 truncate">
                {m(COPY.from[entry.source] ?? COPY.from.other!)}
                {entry.name === null ? null : `: ${plainText(entry.name)}`}
              </span>
              <span className="shrink-0 tabular-nums">{entry.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const textProblem = (answer: ClickAnswer): Msg | string | null => {
  if (answer.state !== "ready") return answer.state === "denied" ? COPY.denied : COPY.failed;
  if (answer.result === "ok") return null;
  if (answer.result !== "bad") return PROBLEMS[answer.result] ?? COPY.failed;
  return answer.problem === "missing"
    ? COPY.missing(answer.name ?? "")
    : COPY.badLine(answer.line ?? 0, plainText(answer.name ?? ""));
};

function AsText({
  bot,
  standing,
  canOperate,
  onChanged,
}: {
  readonly bot: PeepsBot;
  readonly standing: BotStanding;
  readonly canOperate: boolean;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const id = useId();
  const click = useAtomCommand(botClickCommand, { reportFailure: false });
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  const save = async () => {
    setBusy(true);
    const result = await click({
      environmentId: bot.environmentId,
      input: {
        projectId: bot.projectId,
        click: "policy",
        text: text ?? standing.text,
        seen: standing.policyAt,
      },
    });
    setBusy(false);
    const found = result._tag === "Failure" ? COPY.failed : textProblem(result.value);
    setProblem(found);
    setSaved(found === null);
    if (found === null) setText(null);
    onChanged();
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{m(COPY.asText)}</Label>
      <Textarea
        id={id}
        rows={5}
        spellCheck={false}
        value={text ?? standing.text}
        disabled={!canOperate}
        onChange={(event) => {
          setText(event.target.value);
          setSaved(false);
        }}
      />
      <p className="text-xs text-muted-foreground">{m(COPY.textHint)}</p>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {m(problem)}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !canOperate || text === null}
          onClick={() => void save()}
        >
          {m(busy ? COPY.saving : COPY.save)}
        </Button>
        {saved ? (
          <span role="status" className="text-xs text-muted-foreground">
            {m(COPY.saved)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Waiting for the owner's answer counts: changing the mode would end that turn too. */
const isBusy = (chat: EnvironmentThreadShell | null) =>
  chat !== null &&
  (threadRuntimeIsActive(chat.runtime) ||
    (chat.runtime?.activeRunId ?? null) !== null ||
    (chat.latestRun !== null && chat.latestRun.completedAt === null));

/** Says what a preset changes besides, and lets the owner keep the chat and schedules as they are. */
function AskPreset({
  bot,
  preset,
  seen,
  onDone,
}: {
  readonly bot: PeepsBot;
  readonly preset: PresetId;
  readonly seen: string | null;
  readonly onDone: (set: boolean) => void;
}) {
  const m = useMessages();
  const modeLabel = useBotModeLabel();
  const mode: RuntimeMode = PRESET_MODE[preset];
  const mainThreadId = bot.file.mainThreadId as ThreadId | null;
  const mainRef = mainThreadId === null ? null : scopeThreadRef(bot.environmentId, mainThreadId);
  const chat = useQuietThreadShell(mainRef);
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: bot.environmentId, input: {} }),
    m,
  ).data?.tasks;
  const trusted = AsyncResult.getOrElse(
    useAtomValue(
      botSchedulesQuery({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId },
      }),
    ),
    () => null,
  );
  const above = schedulesAbove(tasks ?? [], bot.projectId, mode);
  const chatAbove = chat !== null && isModeAbove(chat.runtimeMode, mode);
  const chatBusy = isBusy(chat);
  const click = useAtomCommand(botClickCommand, { reportFailure: false });
  const setRuntimeMode = useAtomCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: false });
  const trustSaved = useTrustSaved(bot);
  const [lowerChat, setLowerChat] = useState(true);
  const [lowerSchedules, setLowerSchedules] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  // Set, even if the chat or a schedule could not be changed.
  const [saved, setSaved] = useState(false);
  const blocked = chatAbove && lowerChat && chatBusy;

  const lower = async (task: ScheduledTask) => {
    const input = withMode(task, offeredMode(bot.environmentId, task.modelSelection, mode));
    const saved = await upsert({ environmentId: bot.environmentId, input });
    if (saved._tag === "Failure") return false;
    const wasTrusted =
      trusted?.state === "ready" &&
      trusted.schedules.some(
        (entry) =>
          entry.taskId === task.id &&
          entry.state === "confirmed" &&
          // The very words that were confirmed, and not what an agent made of them since.
          stable(entry.terms) === stable(termsOfTask(task)),
      );
    if (wasTrusted) await trustSaved(input, saved.value.task);
    return true;
  };

  const save = async () => {
    setBusy(true);
    setProblem(null);
    const result = clickResult(
      await click({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, click: "preset", preset, seen },
      }),
    );
    if (result !== "ok") {
      setBusy(false);
      setProblem(PROBLEMS[result] ?? COPY.failed);
      return;
    }
    setSaved(true);
    let all = true;
    // As it is right now: it may have begun to work while the question was open.
    const now =
      mainRef === null
        ? null
        : appAtomRegistry.get(environmentThreadShells.quietThreadShellAtom(mainRef));
    if (chatAbove && lowerChat && isBusy(now)) all = false;
    else if (chatAbove && lowerChat && chat !== null) {
      const lowered = await setRuntimeMode({
        environmentId: bot.environmentId,
        input: {
          threadId: chat.id,
          runtimeMode: offeredMode(bot.environmentId, chat.modelSelection, mode),
        },
      });
      all = lowered._tag !== "Failure";
    }
    if (lowerSchedules) for (const task of above) all = (await lower(task)) && all;
    setBusy(false);
    if (all) onDone(true);
    else setProblem(COPY.partly);
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onDone(saved))}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(COPY.askTitle(m(PRESET_COPY[preset].name)))}</DialogTitle>
          <DialogDescription>
            {m(PRESET_COPY[preset].words)} {m(COPY.askIntro)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3 text-sm">
            {preset === "trusted" ? (
              <Alert variant="warning" size="compact">
                <AlertDescription>{m(COPY.trustedWarning)}</AlertDescription>
              </Alert>
            ) : null}
            {chat !== null && !chatAbove && chat.runtimeMode !== mode ? (
              <p className="text-xs text-muted-foreground">
                {m(COPY.chatStays(modeLabel(chat.runtimeMode)))}
              </p>
            ) : null}
            {chatAbove ? (
              <div className="space-y-1">
                <label className="flex items-start gap-2">
                  <Checkbox
                    checked={lowerChat}
                    onCheckedChange={(checked) => setLowerChat(checked === true)}
                  />
                  {m(COPY.chat(modeLabel(chat.runtimeMode)))}
                </label>
                <p className="text-xs text-muted-foreground">
                  {m(blocked ? COPY.chatBusy : COPY.chatLeft(modeLabel(chat.runtimeMode)))}
                </p>
              </div>
            ) : null}
            {above.length > 0 ? (
              <div className="space-y-1">
                <label className="flex items-start gap-2">
                  <Checkbox
                    checked={lowerSchedules}
                    onCheckedChange={(checked) => setLowerSchedules(checked === true)}
                  />
                  {m(COPY.schedules(above.length))}
                </label>
                <p className="text-xs text-muted-foreground">{m(COPY.schedulesLeft)}</p>
              </div>
            ) : null}
            {preset === "careful" ? (
              <p className="text-xs text-muted-foreground">{m(COPY.asksAlone)}</p>
            ) : null}
            {problem === null ? null : (
              <p role="alert" className="text-xs text-destructive-foreground">
                {m(problem)}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>{m(COPY.cancel)}</DialogClose>
          <Button disabled={busy || blocked} onClick={() => void save()}>
            {m(busy ? COPY.saving : COPY.confirm(m(PRESET_COPY[preset].name)))}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
