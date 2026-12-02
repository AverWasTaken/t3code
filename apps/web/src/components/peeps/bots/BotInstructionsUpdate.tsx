import { useAtomValue } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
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
import { Label } from "~/components/ui/label";
import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";

import {
  AGENTS_FILE_NAME,
  planInstructionsUpdate,
  type InstructionsChange,
} from "./botInstructions";
import { botFileQuery, type PeepsBot } from "./botState";
import { writeBotFile } from "./createBot";

const COPY = {
  label: msg("Instructions"),
  offer: (name: string) =>
    msg`Peeps has newer instructions for its bots. ${{ name }}'s don't have everything in them.`,
  review: msg("See what changes"),
  title: (name: string) => msg`Update ${{ name }}'s instructions`,
  intro: msg("This changes AGENTS.md in the bot's folder. Anything you wrote stays as it is."),
  added: msg({ context: "a part of the instructions" })`New`,
  changed: msg({ context: "a part of the instructions" })`Changed`,
  removed: msg({ context: "a part of the instructions" })`Removed`,
  before: msg({ context: "text as it is now" })`Now`,
  after: msg({ context: "text after the update" })`After`,
  start: msg("Opening part"),
  kept: (headings: string) => msg`Left as you wrote it: ${{ headings }}`,
  next: msg("A new chat uses them right away. Your current chat may use them later."),
  done: msg("Instructions updated"),
  update: msg("Update instructions"),
  updating: msg("Updating…"),
  cancel: msg("Cancel"),
  unread: msg("Couldn't read the file. Is the bot's machine connected?"),
  moved: msg("The file changed while this was open. Check the changes again before you update."),
} as const;

/** Writes the update over exactly the file the owner was shown. Null when it worked. */
async function saveInstructions(
  bot: PeepsBot,
  shown: string,
  contents: string,
): Promise<string | Msg | null> {
  const file = instructionsFile(bot);
  const fresh = await executeAtomQuery(appAtomRegistry, file, {
    label: "Read bot instructions",
    reportFailure: false,
    refresh: true,
  });
  if (fresh._tag === "Failure") return COPY.unread;
  if (fresh.value.truncated || fresh.value.contents !== shown) return COPY.moved;
  return writeBotFile(bot.environmentId, bot.workspaceRoot, AGENTS_FILE_NAME, contents).then(
    () => {
      appAtomRegistry.refresh(file);
      return null;
    },
    (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
  );
}

const instructionsFile = (bot: PeepsBot) =>
  botFileQuery({
    environmentId: bot.environmentId,
    input: { cwd: bot.workspaceRoot, relativePath: AGENTS_FILE_NAME },
  });

/** Offers an older bot the current instructions. Shows nothing when there is nothing to update. */
export function BotInstructionsUpdate({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = AsyncResult.getOrElse(useAtomValue(instructionsFile(bot)), () => null);
  // A file that was not read whole must never be written back.
  const update = read === null || read.truncated ? null : planInstructionsUpdate(read.contents);
  if (read === null || update === null) return null;

  const save = async () => {
    setBusy(true);
    setError(null);
    const problem = await saveInstructions(bot, read.contents, update.contents);
    setBusy(false);
    if (problem !== null) {
      setError(m(problem));
      return;
    }
    setOpen(false);
    toastManager.add({ type: "success", title: m(COPY.done) });
  };

  return (
    <div className="space-y-1.5">
      <Label render={<span />}>{m(COPY.label)}</Label>
      <p className="text-xs text-muted-foreground">{m(COPY.offer(bot.file.name))}</p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {m(COPY.review)}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{m(COPY.title(bot.file.name))}</DialogTitle>
            <DialogDescription>{m(COPY.intro)}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-4">
              {update.changes.map((change) => (
                <Change key={`${change.kind}:${change.heading}`} change={change} />
              ))}
              {update.kept.length === 0 ? null : (
                <p className="text-xs text-muted-foreground">
                  {m(COPY.kept(update.kept.join(", ")))}
                </p>
              )}
              <p className="text-xs text-muted-foreground">{m(COPY.next)}</p>
            </div>
          </DialogPanel>
          {error === null ? null : (
            <p role="alert" className="px-6 pb-3 text-xs text-destructive-foreground">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" disabled={busy} />}>
              {m(COPY.cancel)}
            </DialogClose>
            <Button disabled={busy} onClick={() => void save()}>
              {m(busy ? COPY.updating : COPY.update)}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

/** The title above already names the part. */
const withoutHeading = (text: string) => text.replace(/^## .*\n+/, "");

function Change({ change }: { readonly change: InstructionsChange }) {
  const m = useMessages();
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-baseline gap-2 text-sm font-medium">
        {change.heading ?? m(COPY.start)}
        <span className="text-xs font-normal text-muted-foreground">{m(COPY[change.kind])}</span>
      </h3>
      {change.before === null ? null : (
        <Text
          label={change.after === null ? null : m(COPY.before)}
          text={withoutHeading(change.before)}
          removed={change.after === null}
        />
      )}
      {change.after === null ? null : (
        <Text
          label={change.before === null ? null : m(COPY.after)}
          text={withoutHeading(change.after)}
        />
      )}
    </section>
  );
}

function Text({
  label,
  text,
  removed = false,
}: {
  readonly label: string | null;
  readonly text: string;
  readonly removed?: boolean;
}) {
  return (
    <div className="space-y-1">
      {label === null ? null : <p className="text-xs text-muted-foreground">{label}</p>}
      <pre
        className={`rounded-md border bg-muted/40 p-2 font-sans text-xs break-words whitespace-pre-wrap ${removed ? "text-muted-foreground line-through" : ""}`}
      >
        {text}
      </pre>
    </div>
  );
}
