import { useAtomValue } from "@effect/atom-react";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import type { ScheduledTask, ThreadId } from "@t3tools/contracts";
import { T, msg, useMessages, type Msg } from "gt-react";
import { CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { resolveCompatibleRuntimeMode } from "~/components/chat/runtimeModeConfig";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";

import { BotModeSelect, useBotModeLabel } from "./BotModeSelect";
import { BotAdvanced, BotPanelSection } from "./BotPanelSection";
import { useBotThreads, useBotThreadsByStart, type PeepsBot } from "./botState";
import { ScheduleTrust } from "./ScheduleTrust";
import {
  CAREFUL_MODE,
  EMPTY_WEB_DRAFT,
  usesCallerText,
  webAddressDraft,
  webAddressUpsert,
  webRunsAlone,
  webRunsCareful,
  type WebAddressDraft,
} from "./botTasks";
import { maybeScheduledRun } from "./botThreads";
import { defaultBotModel } from "./createBot";
import {
  callResult,
  callThreads,
  callWebAddress,
  type CallResult,
  type TestCall,
} from "./webAddress";

const WEB_COPY = {
  heading: msg("When something calls this web address"),
  intro: (bot: string) =>
    msg`Let other apps, a phone shortcut or a smart home start ${{ bot }} by calling an address.`,
  job: (bot: string) => msg`What should ${{ bot }} do when called?`,
  jobPlaceholder: msg("For example: check my mail folder for new invoices and list them."),
  on: msg({ context: "web address state" })`On`,
  off: msg({ context: "web address state" })`Off`,
  takeCalls: msg("Take calls"),
  switchOn: msg("Switch on"),
  needJob: msg("Say what it should do, then switch it on."),
  save: msg("Save job"),
  saving: msg("Saving…"),
  offNow: msg("Off. The address is kept, but calls are refused."),
  warning: (bot: string) =>
    msg`Anyone who has this address can start ${{ bot }}, up to 60 times a minute, without signing in. Keep it like a password.`,
  careful: (bot: string) =>
    msg`Careful mode: ${{ bot }} can't know who called, so it asks you before it changes files or runs most commands. It can still read files and use Peeps' own tools. If you are away, it waits, and this page says so.`,
  notCareful: (bot: string, mode: string) =>
    msg`This address runs in ${{ mode }} mode, not Careful. Whoever has it can make ${{ bot }} act without asking you.`,
  inChat: msg("This address posts into an existing chat, with that chat's permissions."),
  makeCareful: msg("Switch to Careful"),
  noCareful: msg("This model has no Careful mode. Pick another one in Settings."),
  address: msg("Web address"),
  onlyHere: msg("Only programs on this computer can call it."),
  reachable: msg("It works wherever this machine can be reached, for example over Tailscale."),
  browserCounts: msg("Opening it in a browser counts as a call too."),
  addressLater: msg("The address shows again when the machine is back."),
  copy: msg({ context: "copy the web address" })`Copy`,
  copied: msg({ context: "the web address was copied" })`Copied`,
  test: msg("Test once"),
  testing: msg("Calling…"),
  newAddress: msg("New address"),
  newAddressConfirm: msg("The old address stops working at once. Update anything that uses it."),
  makeNew: msg("Make new address"),
  keep: msg({ context: "keep the current web address" })`Keep`,
  remove: msg("Remove address"),
  removeConfirm: msg("Deletes this address, its job and its calls for good."),
  removeYes: msg("Yes, remove it"),
  turnOffHint: msg(
    "Switch off to stop calls and keep this address. Make a new one if someone else got it.",
  ),
  calls: msg("Last calls"),
  noCalls: msg("No calls yet."),
  callsFailed: msg("Could not load the calls."),
  open: msg({ context: "open the thread of a run" })`Open`,
  advanced: msg({ context: "section with rarely needed settings" })`Advanced`,
  readsCaller: msg(
    "The bot also reads what the caller sends. It is marked as untrusted, but clever text can still trick the bot.",
  ),
  callerText: msg("Let the bot read the call's text"),
  callerTextHint: msg(
    "Off, a call only starts the job, unless the job itself asks for parts of the call.",
  ),
  mode: msg("How it runs"),
  offline: msg("This machine is offline. Calls don't get through and nothing can be changed."),
  noPermission: msg("View only. You can't change this."),
  failed: msg("Could not change the web address."),
  loading: msg("Loading…"),
} as const;

const RESULT_COPY: Record<CallResult, string | Msg> = {
  started: msg({ context: "result of a web call" })`Started`,
  working: msg({ context: "result of a web call" })`Working`,
  needsYou: msg({ context: "result of a web call" })`Waiting for you`,
  finished: msg({ context: "result of a web call" })`Finished`,
  failed: msg({ context: "result of a web call" })`Failed`,
  stopped: msg({ context: "result of a web call" })`Stopped`,
  couldNotStart: msg({ context: "result of a web call" })`Could not start`,
  refusedOff: msg({ context: "result of a web call" })`Refused: switched off`,
  refusedTooMany: msg({ context: "result of a web call" })`Refused: too many calls`,
  refusedSignature: msg({ context: "result of a web call" })`Refused: wrong signature`,
  ignored: msg({ context: "result of a web call" })`Ignored`,
  other: msg({ context: "result of a web call" })`Not run`,
};

function testText(test: TestCall): string | Msg {
  switch (test.kind) {
    case "started":
      return msg("The address works. The run is in the list below.");
    case "unreachable":
      return msg(
        "This device could not reach the address. The machine may be off, or on another network.",
      );
    case "failed":
      return msg`The address answered with an error (${{ status: test.status }}).`;
    case "refused":
      switch (test.reason) {
        case "off":
          return msg("Refused: the address is switched off.");
        case "gone":
          return msg("Refused: this address is not valid any more.");
        case "busy":
          return msg("Refused: too many calls in the last minute.");
        case "signature":
          return msg("Refused: this address only takes signed calls, and the test is not signed.");
        case "policy":
          return msg("Refused: web addresses are not allowed on this machine.");
      }
  }
}

const sameDraft = (a: WebAddressDraft, b: WebAddressDraft) =>
  a.job.trim() === b.job.trim() && a.callerText === b.callerText && a.mode === b.mode;

/** The bot's web address: off until switched on, Careful unless changed under Advanced. */
export function BotWebAddressPanel({
  bot,
  task,
  connected,
  loaded,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask | null;
  readonly connected: boolean;
  /** False while the machine's list of tasks has not been read. */
  readonly loaded: boolean;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const ids = useId();
  const modeLabel = useBotModeLabel();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(bot.environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const denial = managedCapabilityDenial(useManagedPolicy(bot.environmentId), "webhookTasks", m);
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: false });
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });

  const saved = task === null ? EMPTY_WEB_DRAFT : webAddressDraft(task);
  // What was typed here, until it is saved; untouched parts follow the stored task.
  const [edited, setEdited] = useState<Partial<WebAddressDraft>>({});
  const draft: WebAddressDraft = { ...saved, ...edited };
  // Folded until it is used or opened by hand.
  const [open, setOpen] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const model = bot.file.model ?? task?.modelSelection ?? defaultBotModel(bot.environmentId);
  const modes = resolveCompatibleRuntimeMode(
    CAREFUL_MODE,
    providers.find((provider) => provider.instanceId === model?.instanceId)?.supportedRuntimeModes,
  ).modes;
  const modeOk = modes.includes(draft.mode);
  const enabled = task?.enabled === true;
  const dirty = !sameDraft(draft, saved);
  const editable = connected && loaded && canOperate && !busy;
  const complete = draft.job.trim().length > 0 && model !== null && modeOk;

  const run = async <A, E>(action: () => Promise<AtomCommandResult<A, E>>) => {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (result._tag === "Failure") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(WEB_COPY.failed));
      return false;
    }
    return true;
  };

  const store = async (next: WebAddressDraft, nextEnabled: boolean) => {
    if (model === null) return;
    const ok = await run(() =>
      upsert({
        environmentId: bot.environmentId,
        input: webAddressUpsert({
          existing: task,
          botName: bot.file.name,
          projectId: bot.projectId,
          draft: next,
          enabled: nextEnabled,
          model,
        }),
      }),
    );
    if (ok) setEdited({});
  };

  const toggle = (next: boolean) => {
    if (!next && task !== null) {
      void run(() =>
        setEnabled({ environmentId: bot.environmentId, input: { id: task.id, enabled: false } }),
      );
      return;
    }
    if (next && complete) void store(draft, true);
  };

  const status =
    error !== null ? (
      <p role="alert" className="text-xs text-destructive-foreground">
        {error}
      </p>
    ) : !connected ? (
      <p className="text-xs text-warning-foreground">{m(WEB_COPY.offline)}</p>
    ) : !loaded ? (
      <p className="text-xs text-muted-foreground" role="status">
        {m(WEB_COPY.loading)}
      </p>
    ) : denial !== undefined ? (
      <p className="text-xs text-warning-foreground">{denial}</p>
    ) : !canOperate ? (
      <p className="text-xs text-muted-foreground">{m(WEB_COPY.noPermission)}</p>
    ) : null;

  return (
    <BotPanelSection
      title={m(WEB_COPY.heading)}
      status={loaded ? m(enabled ? WEB_COPY.on : WEB_COPY.off) : undefined}
      open={open ?? task !== null}
      onOpenChange={setOpen}
    >
      <p className="text-xs text-muted-foreground">{m(WEB_COPY.intro(bot.file.name))}</p>
      {status}
      {task === null ? null : (
        <label className="flex items-center gap-2 text-xs pointer-coarse:min-h-11">
          <Switch
            checked={enabled}
            disabled={!editable || (!enabled && (!complete || denial !== undefined))}
            onCheckedChange={toggle}
          />
          {m(WEB_COPY.takeCalls)}
        </label>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-job`}>{m(WEB_COPY.job(bot.file.name))}</Label>
        <Textarea
          id={`${ids}-job`}
          rows={3}
          value={draft.job}
          disabled={!connected || !loaded}
          placeholder={m(WEB_COPY.jobPlaceholder)}
          onChange={(event) => setEdited({ ...edited, job: event.target.value })}
        />
        {usesCallerText(draft) ? (
          <p className="text-xs text-warning-foreground">{m(WEB_COPY.readsCaller)}</p>
        ) : null}
      </div>
      {task === null || enabled ? (
        <>
          <Alert role="note" variant="warning" size="compact" controlAlignment="first-line">
            <TriangleAlertIcon />
            <AlertDescription>{m(WEB_COPY.warning(bot.file.name))}</AlertDescription>
          </Alert>
          {draft.mode === CAREFUL_MODE ? (
            <p className="text-xs text-muted-foreground">{m(WEB_COPY.careful(bot.file.name))}</p>
          ) : null}
        </>
      ) : null}
      {draft.mode !== CAREFUL_MODE && draft.mode !== saved.mode ? (
        <p className="text-xs text-warning-foreground">
          {m(WEB_COPY.notCareful(bot.file.name, modeLabel(draft.mode)))}
        </p>
      ) : null}
      {modeOk ? null : (
        <p className="text-xs text-destructive-foreground">{m(WEB_COPY.noCareful)}</p>
      )}
      {task !== null && !webRunsCareful(task) ? (
        <Alert variant="error" size="compact" controlAlignment="first-line">
          <TriangleAlertIcon />
          <AlertDescription>
            {webRunsAlone(task)
              ? m(WEB_COPY.notCareful(bot.file.name, modeLabel(task.runtimeMode)))
              : m(WEB_COPY.inChat)}
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              disabled={!editable || !modes.includes(CAREFUL_MODE)}
              onClick={() => void store({ ...saved, mode: CAREFUL_MODE }, task.enabled)}
            >
              {m(WEB_COPY.makeCareful)}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {task === null ? null : (
        <WebAddress
          key={task.id}
          bot={bot}
          task={task}
          editable={editable}
          connected={connected}
          dirty={dirty}
          run={run}
          onOpenThread={onOpenThread}
        />
      )}
      {task === null || !connected ? null : <ScheduleTrust bot={bot} task={task} />}
      <BotAdvanced label={m(WEB_COPY.advanced)}>
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs pointer-coarse:min-h-11">
            <Switch
              checked={draft.callerText}
              disabled={!editable}
              onCheckedChange={(callerText) => setEdited({ ...edited, callerText })}
            />
            {m(WEB_COPY.callerText)}
          </label>
          <p className="text-xs text-muted-foreground">{m(WEB_COPY.callerTextHint)}</p>
        </div>
        <div className="space-y-1.5">
          <Label render={<span />}>{m(WEB_COPY.mode)}</Label>
          <BotModeSelect
            value={draft.mode}
            modes={modes}
            disabled={!editable}
            onChange={(mode) => setEdited({ ...edited, mode })}
          />
        </div>
        {task === null ? null : (
          <RemoveAddress bot={bot} task={task} editable={editable} run={run} />
        )}
      </BotAdvanced>
      {task === null ? (
        <div className="space-y-1.5">
          <Button
            size="sm"
            disabled={!editable || !complete || denial !== undefined}
            onClick={() => void store(draft, true)}
          >
            {m(busy ? WEB_COPY.saving : WEB_COPY.switchOn)}
          </Button>
          {editable && draft.job.trim().length === 0 ? (
            <p className="text-xs text-muted-foreground">{m(WEB_COPY.needJob)}</p>
          ) : null}
        </div>
      ) : dirty ? (
        <Button
          size="sm"
          disabled={!editable || !complete}
          onClick={() => void store(draft, task.enabled)}
        >
          {busy ? m(WEB_COPY.saving) : m(WEB_COPY.save)}
        </Button>
      ) : null}
    </BotPanelSection>
  );
}

type Run = <A, E>(action: () => Promise<AtomCommandResult<A, E>>) => Promise<boolean>;

function WebAddress({
  bot,
  task,
  editable,
  connected,
  dirty,
  run,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask;
  readonly editable: boolean;
  readonly connected: boolean;
  /** A test runs the saved job, so it waits until what is on screen is saved. */
  readonly dirty: boolean;
  readonly run: Run;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const ids = useId();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(bot.environmentId);
  const rotate = useAtomCommand(serverEnvironment.rotateScheduledTaskWebhookToken, {
    reportFailure: false,
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "web address",
      unavailableMessage: msg("This browser does not allow copying here."),
      failureMessage: msg("Could not copy the web address."),
    },
  });
  const [confirming, setConfirming] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestCall | null>(null);
  const [testCount, setTestCount] = useState(0);
  if (task.webhook === undefined) return null;
  const { address, copyable } = webhookAddress(task.webhook, httpBaseUrl, m);
  // T3's own note points at T3 Connect, which Peeps does not offer.
  const note =
    task.webhook.url !== null || !copyable
      ? null
      : isLocalLoopbackHost(new URL(address).hostname)
        ? WEB_COPY.onlyHere
        : WEB_COPY.reachable;

  const testOnce = async () => {
    setTesting(true);
    setTest(null);
    const result = await callWebAddress(address);
    setTesting(false);
    setTest(result);
    setTestCount(testCount + 1);
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-address`}>{m(WEB_COPY.address)}</Label>
        {copyable ? (
          <div className="flex items-center gap-2">
            <Input
              id={`${ids}-address`}
              readOnly
              size="sm"
              value={address}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button size="sm" variant="outline" onClick={() => copyToClipboard(address, undefined)}>
              <CopyIcon />
              {m(isCopied ? WEB_COPY.copied : WEB_COPY.copy)}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{m(WEB_COPY.addressLater)}</p>
        )}
        {task.enabled ? null : (
          <p className="text-xs text-warning-foreground">{m(WEB_COPY.offNow)}</p>
        )}
        <p className="text-xs text-muted-foreground">
          {note === null ? null : `${m(note)} `}
          {m(WEB_COPY.browserCounts)}
        </p>
        <p className="text-xs text-muted-foreground">{m(WEB_COPY.turnOffHint)}</p>
      </div>
      {confirming ? (
        <div className="space-y-2 rounded-lg border bg-card px-3 py-2">
          <p className="text-xs">{m(WEB_COPY.newAddressConfirm)}</p>
          <div className="flex gap-1.5">
            <Button
              size="xs"
              variant="destructive"
              disabled={!editable}
              onClick={() => {
                setTest(null);
                void run(() =>
                  rotate({ environmentId: bot.environmentId, input: { id: task.id } }),
                ).then(() => setConfirming(false));
              }}
            >
              {m(WEB_COPY.makeNew)}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setConfirming(false)}>
              {m(WEB_COPY.keep)}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!editable || !copyable || !task.enabled || dirty || testing}
            onClick={() => void testOnce()}
          >
            {m(testing ? WEB_COPY.testing : WEB_COPY.test)}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!editable}
            onClick={() => setConfirming(true)}
          >
            {m(WEB_COPY.newAddress)}
          </Button>
        </div>
      )}
      {test === null || !connected ? null : (
        <p
          role="status"
          className={cn(
            "text-xs",
            test.kind === "started" ? "text-success-foreground" : "text-destructive-foreground",
          )}
        >
          {m(testText(test))}
        </p>
      )}
      <LastCalls
        bot={bot}
        task={task}
        connected={connected}
        testCount={testCount}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}

const CALLS_SHOWN = 10;
const CALLS_REFRESH_MS = 10_000;

function LastCalls({
  bot,
  task,
  connected,
  testCount,
  onOpenThread,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask;
  readonly connected: boolean;
  readonly testCount: number;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const byStart = useBotThreadsByStart(bot);
  const known = new Set([...byStart.values()].map((thread) => thread.id));
  const unknown = useBotThreads(bot).filter(
    (thread) => maybeScheduledRun(thread) && !known.has(thread.id),
  );
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTaskWebhookDeliveries({
      environmentId: bot.environmentId,
      input: { id: task.id, acceptAnyOutcome: true },
    }),
    m,
  );
  const refresh = useEffectEvent((_reason: string) => query.refresh());
  // A started run changes the task, so its call shows at once.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list has no subscription, so it is read again
  useEffect(() => {
    if (connected) refresh(`${task.updatedAt} ${testCount}`);
  }, [connected, task.updatedAt, testCount]);
  // A refused call changes nothing else, so those are looked for while the list is on screen.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls a list that has no subscription
  useEffect(() => {
    if (!connected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh("timer");
    }, CALLS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [connected]);

  const calls = query.data?.deliveries ?? null;
  const threads = callThreads({ calls: calls ?? [], byStart, unknown, title: task.title });
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium">{m(WEB_COPY.calls)}</h3>
      {calls === null ? (
        <p className="text-xs text-muted-foreground" role="status">
          {m(query.error === null ? WEB_COPY.loading : WEB_COPY.callsFailed)}
        </p>
      ) : calls.length === 0 ? (
        <p className="text-xs text-muted-foreground">{m(WEB_COPY.noCalls)}</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {calls.slice(0, CALLS_SHOWN).map((call) => {
            const thread = threads.get(call.id) ?? null;
            const result = callResult(call, thread, nowMs);
            return (
              <li
                key={call.id}
                className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11 px-3 py-1 text-xs"
              >
                <time dateTime={call.receivedAt} className="shrink-0 text-muted-foreground">
                  {formatRelativeTimeLabel(
                    call.receivedAt,
                    Math.max(nowMs, Date.parse(call.receivedAt)),
                    m,
                  )}
                </time>
                <span className={cn("min-w-0 flex-1", RESULT_CLASS[result])}>
                  {m(RESULT_COPY[result])}
                </span>
                {thread === null ? null : (
                  <Button size="xs" variant="ghost" onClick={() => onOpenThread(thread.id)}>
                    {m(WEB_COPY.open)}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const RESULT_CLASS: Partial<Record<CallResult, string>> = {
  needsYou: "text-warning-foreground",
  finished: "text-success-foreground",
  failed: "text-destructive-foreground",
  couldNotStart: "text-destructive-foreground",
};

function RemoveAddress({
  bot,
  task,
  editable,
  run,
}: {
  readonly bot: PeepsBot;
  readonly task: ScheduledTask;
  readonly editable: boolean;
  readonly run: Run;
}) {
  const m = useMessages();
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button
        size="sm"
        variant="destructive-outline"
        disabled={!editable}
        onClick={() => setConfirming(true)}
      >
        {m(WEB_COPY.remove)}
      </Button>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-xs">{m(WEB_COPY.removeConfirm)}</p>
      <div className="flex gap-1.5">
        <Button
          size="sm"
          variant="destructive"
          disabled={!editable}
          onClick={() =>
            void run(() => remove({ environmentId: bot.environmentId, input: { id: task.id } }))
          }
        >
          {m(WEB_COPY.removeYes)}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
          <T context="keep the web address instead of removing it">Keep it</T>
        </Button>
      </div>
    </div>
  );
}
