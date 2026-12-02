import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages, type Msg } from "gt-react";
import { useState } from "react";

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
import { toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { startBotChat } from "../bots/createBot";
import type { PeepsBot } from "../bots/botState";
import { refusalWords } from "./activityCopy";
import { chatForeignQuery, clickResult, coverChatCommand, type ChatQuestion } from "./peepsApi";
import { plainText } from "./plainText";

const COPY = {
  title: msg("Bot tools are off in this chat"),
  intro: msg(
    "Something you didn't write came into this chat, so the bot can't use bot tools here, like looking up your other bots. Chatting still works.",
  ),
  list: msg("What came in"),
  fromBot: (name: string, bot: string) => msg`From your bot ${{ bot }}, chat “${{ name }}”`,
  from: (name: string) => msg`From the chat “${{ name }}”`,
  fromSchedule: (name: string) => msg`From the schedule “${{ name }}”`,
  fromMachine: msg("From another machine"),
  fromPullRequest: msg("From a pull request"),
  fromUnknown: msg("From another chat"),
  showAll: msg("Show all"),
  showLess: msg("Show less"),
  cannotShow: msg("This can't be shown here."),
  warning: msg(
    "If you allow it, these words count as if you had written them, and the bot may still do what they say. Only allow it if every one of them is fine with you. The next message from somebody else turns bot tools off again.",
  ),
  blocked: {
    "cannot-be-shown": msg(
      "Something in this list can't be shown in full, so bot tools stay off in this chat. A new chat starts clean.",
    ),
    "too-many": msg(
      "There is too much to go through, so bot tools stay off in this chat. A new chat starts clean.",
    ),
    working: msg("The bot or something it started is still working here. Wait until it is done."),
    "not-the-bot": msg("This isn't one of the bot's own chats, so bot tools don't work here."),
  } as Record<string, Msg | string>,
  allow: msg("Use bot tools in this chat again"),
  allowing: msg("Allowing…"),
  newChat: msg("Start a new main chat"),
  newChatHint: msg("This one stays in the Runs tab."),
  close: msg("Close"),
  allowed: msg("Bot tools work in this chat again"),
  changed: msg("Something changed while this was open. Look again before you allow it."),
  failed: msg("That didn't work. Try again."),
  isNew: msg("The list changed while this was open. Look at it again."),
  looked: msg("I've looked"),
  unread: msg("Press Show all on each long message first."),
  loading: msg("Loading…"),
  nothing: msg("Bot tools work in this chat."),
  denied: msg("Your sign-in on this machine can't change this."),
} as const;

const fromWords = (item: ChatQuestion["items"][number]) =>
  item.from === "schedule" && item.name !== null
    ? COPY.fromSchedule(plainText(item.name))
    : item.name !== null
      ? item.bot !== null
        ? COPY.fromBot(plainText(item.name), plainText(item.bot))
        : COPY.from(plainText(item.name))
      : item.from === "machine"
        ? COPY.fromMachine
        : item.from === "pull-request"
          ? COPY.fromPullRequest
          : COPY.fromUnknown;

const LONG = 400;

const isLong = (text: string | null) => {
  if (text === null) return false;
  const shown = plainText(text);
  return shown.length > LONG || shown.split("\n").length > 6;
};

function ForeignItem({
  item,
  open,
  onOpenChange,
}: {
  readonly item: ChatQuestion["items"][number];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const nowMinute = useNowMinute();
  const text = item.text === null ? null : plainText(item.text);
  const long = isLong(item.text);
  return (
    <li className="space-y-1 px-3 py-2">
      <div className="flex items-baseline gap-2 text-xs text-muted-foreground">
        <p className="min-w-0 flex-1 break-words">
          {m(fromWords(item))}
          {" · "}
          {m(refusalWords(item.why))}
        </p>
        {item.at === null ? null : (
          <time dateTime={item.at} className="shrink-0 tabular-nums">
            {formatRelativeTimeLabel(item.at, Date.parse(`${nowMinute}:00.000Z`), m)}
          </time>
        )}
      </div>
      {text === null ? (
        <p className="text-xs text-warning-foreground">{m(COPY.cannotShow)}</p>
      ) : (
        <>
          <p
            className={`whitespace-pre-wrap break-words text-sm ${long && !open ? "line-clamp-4" : ""}`}
          >
            {text}
          </p>
          {long ? (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={open}
              onClick={() => onOpenChange(!open)}
            >
              {m(open ? COPY.showLess : COPY.showAll)}
            </Button>
          ) : null}
        </>
      )}
    </li>
  );
}

/** Everything somebody else put into a chat, and the owner's two ways on. */
export function ChatToolsDialog({
  bot,
  threadId,
  open,
  onOpenChange,
  onNewChat,
}: {
  readonly bot: PeepsBot;
  readonly threadId: ThreadId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The bot has another main chat now. */
  readonly onNewChat: () => void;
}) {
  const m = useMessages();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(COPY.title)}</DialogTitle>
          <DialogDescription>{m(COPY.intro)}</DialogDescription>
        </DialogHeader>
        {open ? (
          <Question
            bot={bot}
            threadId={threadId}
            onDone={() => onOpenChange(false)}
            onNewChat={onNewChat}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function Question({
  bot,
  threadId,
  onDone,
  onNewChat,
}: {
  readonly bot: PeepsBot;
  readonly threadId: ThreadId;
  readonly onDone: () => void;
  readonly onNewChat: () => void;
}) {
  const m = useMessages();
  const query = chatForeignQuery({
    environmentId: bot.environmentId,
    input: { projectId: bot.projectId, threadId },
  });
  const answer = AsyncResult.getOrElse(useAtomValue(query), () => null);
  const refresh = useAtomRefresh(query);
  const cover = useAtomCommand(coverChatCommand, { reportFailure: false });
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Msg | string | null>(null);

  const [allowing, setAllowing] = useState(false);
  const allow = async (digest: string) => {
    setBusy(true);
    setAllowing(true);
    setError(null);
    const result = clickResult(
      await cover({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, threadId, digest },
      }),
    );
    setBusy(false);
    setAllowing(false);
    refresh();
    if (result === "ok") {
      toastManager.add({ type: "success", title: m(COPY.allowed) });
      onDone();
    } else {
      setError(
        result === "changed" || result === "blocked"
          ? COPY.changed
          : result === "denied"
            ? COPY.denied
            : COPY.failed,
      );
    }
  };
  const fresh = async () => {
    setBusy(true);
    setError(null);
    const problem = await startBotChat(bot).then(
      () => null,
      (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
    );
    setBusy(false);
    if (problem === null) {
      onNewChat();
      onDone();
    } else setError(problem);
  };

  const ready = answer?.state === "ready" ? answer : null;
  // What the owner has looked at. The list is read again while it is open, and a line that comes in
  // under the pointer must not be agreed to.
  const [seen, setSeen] = useState<string | null>(null);
  if (seen === null && ready !== null) setSeen(ready.digest);
  const isNew = ready !== null && seen !== null && seen !== ready.digest;
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  // A cut text counts as seen once it was opened.
  const unread = ready?.items.some((item) => isLong(item.text) && !opened.has(item.key)) === true;
  const mayAllow =
    ready !== null && ready.blocked === null && ready.items.length > 0 && !isNew && !unread;
  return (
    <>
      <DialogPanel>
        {ready === null ? (
          <p className="text-sm text-muted-foreground" role="status">
            {m(answer === null ? COPY.loading : COPY.failed)}
          </p>
        ) : ready.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {m(
              ready.blocked === null ? COPY.nothing : (COPY.blocked[ready.blocked] ?? COPY.failed),
            )}
          </p>
        ) : (
          <div className="space-y-3">
            <h3 className="text-sm font-medium">{m(COPY.list)}</h3>
            <ul className="divide-y rounded-lg border bg-card">
              {ready.items.map((item) => (
                <ForeignItem
                  key={item.key}
                  item={item}
                  open={opened.has(item.key) && !folded.has(item.key)}
                  onOpenChange={(open) => {
                    setOpened(new Set([...opened, item.key]));
                    setFolded(
                      new Set(
                        open
                          ? [...folded].filter((key) => key !== item.key)
                          : [...folded, item.key],
                      ),
                    );
                  }}
                />
              ))}
            </ul>
            <p className="text-xs text-warning-foreground">
              {m(
                ready.blocked === null
                  ? COPY.warning
                  : (COPY.blocked[ready.blocked] ?? COPY.failed),
              )}
            </p>
          </div>
        )}
        {unread && ready?.blocked === null ? (
          <p className="pt-2 text-xs text-muted-foreground">{m(COPY.unread)}</p>
        ) : null}
        {isNew ? (
          <div role="alert" className="flex items-center justify-between gap-2 pt-2">
            <p className="text-xs text-warning-foreground">{m(COPY.isNew)}</p>
            <Button size="xs" variant="outline" onClick={() => setSeen(ready.digest)}>
              {m(COPY.looked)}
            </Button>
          </div>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="pt-2 text-xs text-destructive-foreground">
            {m(error)}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="ghost" />}>{m(COPY.close)}</DialogClose>
        <Button
          variant="outline"
          disabled={busy || !canOperate || !mayAllow}
          onClick={() => {
            if (ready !== null) void allow(ready.digest);
          }}
        >
          {m(allowing ? COPY.allowing : COPY.allow)}
        </Button>
        <Button
          disabled={busy || !canOperate}
          title={m(COPY.newChatHint)}
          onClick={() => void fresh()}
        >
          {m(COPY.newChat)}
        </Button>
      </DialogFooter>
    </>
  );
}
