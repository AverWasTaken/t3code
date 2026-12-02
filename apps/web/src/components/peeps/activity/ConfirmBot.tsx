import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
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
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import type { PeepsBot } from "../bots/botState";
import { botIdentityQuery, clickResult, confirmBotCommand } from "./peepsApi";
import { plainText } from "./plainText";

const COPY = {
  newTitle: msg("Is this your bot?"),
  newIntro: msg(
    "Something outside Peeps made or changed this bot, so Peeps can't tell if it's yours. Until you say yes, it can't use bot tools, like looking up your other bots.",
  ),
  movedTitle: msg("Did you move this bot?"),
  movedIntro: msg(
    "This bot's folder is not the one Peeps knows. Until you say yes, it can't use bot tools. If you didn't move it, remove the bot here and check what did.",
  ),
  before: msg({ context: "a bot's folder as Peeps knows it" })`Before`,
  now: msg({ context: "a bot's folder as it is now" })`Now`,
  folder: msg("Folder"),
  yes: msg("Yes, this is my bot"),
  saving: msg("Saving…"),
  notNow: msg("Not now"),
  changed: msg("It changed while this was open. Look again."),
  showNew: msg("Show what it is now"),
  taken: msg("Another project already has this folder. Remove one of the two first."),
  denied: msg("Your sign-in on this machine can't change this."),
  failed: msg("That didn't work. Try again."),
} as const;

const PROBLEMS: Record<string, Msg | string> = {
  changed: COPY.changed,
  taken: COPY.taken,
  denied: COPY.denied,
};

/** The owner says that a bot's project and folder are theirs, after seeing both. */
export function ConfirmBotDialog({
  bot,
  open,
  onOpenChange,
}: {
  readonly bot: PeepsBot;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const query = botIdentityQuery({
    environmentId: bot.environmentId,
    input: { projectId: bot.projectId },
  });
  const answer = AsyncResult.getOrElse(useAtomValue(query), () => null);
  const refresh = useAtomRefresh(query);
  const confirm = useAtomCommand(confirmBotCommand, { reportFailure: false });
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(bot.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  const fresh = answer?.state === "ready" && answer.path !== undefined ? answer : null;
  // What the owner looks at is what is sent, whatever the next answer says.
  const [seen, setSeen] = useState<typeof fresh>(null);
  if (open && seen === null && fresh !== null) setSeen(fresh);
  if (!open && seen !== null) setSeen(null);
  const ready = seen ?? fresh;
  const isNew =
    seen !== null &&
    fresh !== null &&
    (seen.path !== fresh.path || seen.knownFolder !== fresh.knownFolder);
  const folder = ready?.folder;
  const known = ready?.knownFolder ?? null;
  const moved = known !== null;

  const save = async () => {
    if (folder === undefined) return;
    setBusy(true);
    setProblem(null);
    const result = clickResult(
      await confirm({
        environmentId: bot.environmentId,
        input: { projectId: bot.projectId, folder, known },
      }),
    );
    setBusy(false);
    refresh();
    if (result === "ok") onOpenChange(false);
    else setProblem(PROBLEMS[result] ?? COPY.failed);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(moved ? COPY.movedTitle : COPY.newTitle)}</DialogTitle>
          <DialogDescription>{m(moved ? COPY.movedIntro : COPY.newIntro)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <dl className="space-y-2 text-sm">
            {moved ? (
              <div>
                <dt className="text-xs text-muted-foreground">{m(COPY.before)}</dt>
                <dd className="break-all font-mono">{plainText(known)}</dd>
              </div>
            ) : null}
            <div>
              <dt className="text-xs text-muted-foreground">{m(moved ? COPY.now : COPY.folder)}</dt>
              <dd className="break-all font-mono">{plainText(ready?.path ?? "")}</dd>
            </div>
          </dl>
          {isNew ? (
            <div role="alert" className="flex items-center justify-between gap-2 pt-2">
              <p className="text-xs text-warning-foreground">{m(COPY.changed)}</p>
              <Button size="xs" variant="outline" onClick={() => setSeen(fresh)}>
                {m(COPY.showNew)}
              </Button>
            </div>
          ) : null}
          {problem === null ? null : (
            <p role="alert" className="pt-2 text-xs text-destructive-foreground">
              {m(problem)}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>{m(COPY.notNow)}</DialogClose>
          <Button
            disabled={busy || !canOperate || folder === undefined || isNew}
            onClick={() => void save()}
          >
            {m(busy ? COPY.saving : COPY.yes)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
