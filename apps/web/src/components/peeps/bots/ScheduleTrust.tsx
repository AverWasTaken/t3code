import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { RuntimeMode, ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, useLocale, useMessages, type Msg } from "gt-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";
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
import { scheduleLabel } from "~/components/settings/scheduledTasksSettings.logic";

import {
  botSchedulesQuery,
  clickResult,
  trustScheduleCommand,
  type ScheduleTerms,
} from "../activity/peepsApi";
import { plainText } from "../activity/plainText";
import { momentText } from "../when/whenText";
import { viewerTimeZone } from "../when/zoneTime";
import { useBotModeLabel } from "./BotModeSelect";
import type { PeepsBot } from "./botState";
import { savedAsSent, stable, termsOfTask } from "./scheduleTerms";

const COPY = {
  notConfirmed: msg("Not confirmed yet"),
  changed: msg("Changed since you confirmed it"),
  hint: msg(
    "It still runs, but the bot can't use bot tools in those runs. If it runs in the bot's chat, bot tools stop in that chat too.",
  ),
  look: msg("Trust this schedule"),
  lookNamed: (title: string) => msg`Trust the schedule “${{ title }}”`,
  title: msg("Trust this schedule?"),
  intro: msg("This is exactly what it does. Anything an agent changes later is asked about again."),
  job: msg("What the bot is told"),
  when: msg("When"),
  where: msg("Where"),
  newChat: msg("In a chat of its own, in the bot's folder"),
  mainChat: msg("In the bot's main chat"),
  otherChat: msg("In one of its other chats"),
  inChatMode: msg("With that chat's permissions and model"),
  forgets: msg("Without remembering what was said there before"),
  mode: msg("Permissions"),
  model: msg("Model"),
  interaction: msg({ context: "a schedule's way of working, such as plan" })`Way of working`,
  web: msg("Whenever its web address is called, by anyone who has the address"),
  cannot: msg(
    "This one can't be trusted, because it runs outside the bot's own folder. Its runs can't use bot tools.",
  ),
  trust: msg("Trust it"),
  trusting: msg("Saving…"),
  cancel: msg("Not now"),
  changedNow: msg("It changed while this was open. Look at it again."),
  showNew: msg("Show what it is now"),
  gone: msg("It isn't there any more."),
  denied: msg("Your sign-in on this machine can't change this."),
  failed: msg("That didn't work. Try again."),
} as const;

const PROBLEMS: Record<string, Msg | string> = {
  changed: COPY.changedNow,
  gone: COPY.gone,
  cannot: COPY.cannot,
  denied: COPY.denied,
};

const schedulesQuery = (bot: PeepsBot) =>
  botSchedulesQuery({ environmentId: bot.environmentId, input: { projectId: bot.projectId } });

/** What saving on the bot's page also does: the owner just wrote it, so it is theirs. */
export function useTrustSaved(bot: PeepsBot) {
  const trust = useAtomCommand(trustScheduleCommand, { reportFailure: false });
  return async (sent: ScheduledTaskUpsertInput, saved: ScheduledTask) => {
    if (savedAsSent(sent, saved)) {
      await trust({
        environmentId: bot.environmentId,
        input: { taskId: saved.id, seen: termsOfTask(saved) },
      });
    }
    appAtomRegistry.refresh(schedulesQuery(bot));
  };
}

/** "Not confirmed yet" with the click that trusts it. Nothing on a machine that doesn't ask. */
export function ScheduleTrust({
  bot,
  task,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const answer = AsyncResult.getOrElse(useAtomValue(schedulesQuery(bot)), () => null);
  const entry =
    answer?.state === "ready"
      ? answer.schedules.find((candidate) => candidate.taskId === task.id)
      : undefined;
  if (entry === undefined || entry.state === "confirmed") {
    // Not again by itself when the schedule is another one by then.
    if (open) setOpen(false);
    return null;
  }
  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="text-warning-foreground">
          {m(entry.state === "changed" ? COPY.changed : COPY.notConfirmed)}
        </p>
        <Button
          size="xs"
          variant="outline"
          aria-label={m(COPY.lookNamed(task.title))}
          onClick={() => setOpen(true)}
        >
          {m(COPY.look)}
        </Button>
      </div>
      <p className="text-muted-foreground">{m(COPY.hint)}</p>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{m(COPY.title)}</DialogTitle>
            <DialogDescription>{m(COPY.intro)}</DialogDescription>
          </DialogHeader>
          {open ? (
            <Terms
              bot={bot}
              task={task}
              fresh={entry.terms}
              canBeTrusted={entry.canBeTrusted}
              onDone={() => setOpen(false)}
            />
          ) : null}
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function Terms({
  bot,
  task,
  fresh,
  canBeTrusted,
  onDone,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask;
  readonly fresh: ScheduleTerms;
  readonly canBeTrusted: boolean;
  readonly onDone: () => void;
}) {
  const m = useMessages();
  const locale = useLocale();
  const nowMinute = useNowMinute();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const refresh = useAtomRefresh(schedulesQuery(bot));
  const trust = useAtomCommand(trustScheduleCommand, { reportFailure: false });
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const zone = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: bot.environmentId, input: {} }),
    m,
  ).data?.timeZone;
  const modeLabel = useBotModeLabel();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  // What the owner looks at is what is sent. An agent may change the schedule meanwhile.
  const [terms, setTerms] = useState(fresh);
  const isNew = stable(terms) !== stable(fresh);
  const schedule = terms.schedule as ScheduledTask["schedule"];
  const model = terms.modelSelection as ScheduledTask["modelSelection"];
  const inChat = terms.threadMode !== "new_thread";

  const save = async () => {
    setBusy(true);
    setProblem(null);
    const result = clickResult(
      await trust({
        environmentId: bot.environmentId,
        input: { taskId: task.id, seen: terms },
      }),
    );
    setBusy(false);
    refresh();
    if (result === "ok") onDone();
    else setProblem(PROBLEMS[result] ?? COPY.failed);
  };

  return (
    <>
      <DialogPanel>
        <dl className="space-y-3 text-sm">
          <Row label={m(COPY.job)}>
            <span className="whitespace-pre-wrap">{plainText(terms.prompt)}</span>
          </Row>
          <Row label={m(COPY.when)}>
            {schedule.type === "webhook"
              ? m(COPY.web)
              : schedule.type === "once"
                ? momentText(Date.parse(schedule.runAt), {
                    timeZone: viewerTimeZone(),
                    timestampFormat,
                    locale,
                    now: Date.parse(`${nowMinute}:00.000Z`),
                  })
                : scheduleLabel(schedule, timestampFormat, zone, task.nextRunAt, m, locale)}
          </Row>
          <Row label={m(COPY.where)}>
            {m(
              !inChat
                ? COPY.newChat
                : terms.threadId === bot.file.mainThreadId
                  ? COPY.mainChat
                  : COPY.otherChat,
            )}
            {inChat ? <span className="block">{m(COPY.inChatMode)}</span> : null}
            {terms.threadMode === "fresh_session" ? (
              <span className="block">{m(COPY.forgets)}</span>
            ) : null}
          </Row>
          {inChat ? null : (
            <>
              <Row label={m(COPY.mode)}>{modeLabel(terms.runtimeMode as RuntimeMode)}</Row>
              {terms.interactionMode === "default" ? null : (
                <Row label={m(COPY.interaction)}>{plainText(terms.interactionMode)}</Row>
              )}
              <Row label={m(COPY.model)}>
                {plainText(`${model.instanceId} · ${model.model}`)}
                {model.options === undefined ? null : (
                  <span className="block break-all">{plainText(stable(model.options))}</span>
                )}
              </Row>
            </>
          )}
        </dl>
        {isNew ? (
          <div role="alert" className="flex items-center justify-between gap-2 pt-3">
            <p className="text-xs text-warning-foreground">{m(COPY.changedNow)}</p>
            <Button size="xs" variant="outline" onClick={() => setTerms(fresh)}>
              {m(COPY.showNew)}
            </Button>
          </div>
        ) : null}
        {canBeTrusted ? null : (
          <p className="pt-3 text-xs text-warning-foreground">{m(COPY.cannot)}</p>
        )}
        {problem === null ? null : (
          <p role="alert" className="pt-3 text-xs text-destructive-foreground">
            {m(problem)}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" />}>{m(COPY.cancel)}</DialogClose>
        <Button
          disabled={busy || !canOperate || !canBeTrusted || isNew}
          onClick={() => void save()}
        >
          {m(busy ? COPY.trusting : COPY.trust)}
        </Button>
      </DialogFooter>
    </>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
