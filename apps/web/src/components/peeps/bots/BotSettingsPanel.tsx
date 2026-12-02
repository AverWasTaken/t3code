import { useAtomValue } from "@effect/atom-react";
import type { ModelSelection } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { FolderOpenIcon } from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { useId, useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";

import { FacePicker } from "../faces/FacePicker";
import type { FaceSpec } from "../faces/faceSpec";
import { BotPermissions } from "../permissions/BotPermissions";
import { BotInstructionsUpdate } from "./BotInstructionsUpdate";
import { BotModelOptions, BotModelPicker } from "./BotModelPicker";
import { SOUL_FILE_NAME } from "./botFiles";
import { botFileQuery, type PeepsBot } from "./botState";
import { defaultBotModel, removeBotProject, saveBotFile, writeBotFile } from "./createBot";

const BOT_SETTINGS_COPY = {
  face: msg("Face"),
  name: msg("Name"),
  soul: msg("Personality and job"),
  soulHint: msg(
    "This is SOUL.md in the bot's folder. The bot reads it at the start of every task.",
  ),
  model: msg("Model"),
  modelHint: msg("Used for new chats and scheduled runs. Your current chat keeps its own model."),
  folder: msg("Bot folder"),
  folderHint: msg(
    "Everything about this bot lives here as plain files: SOUL.md, MEMORY.md, AGENTS.md, and skills.",
  ),
  openFolder: msg("Open folder"),
  save: msg("Save"),
  saving: msg("Saving…"),
  saved: msg("Saved"),
  remove: msg("Remove bot"),
  removeHint: (name: string) =>
    msg`Removes ${{ name }} from Peeps, with its chats and schedule. Its folder and files stay on disk.`,
  removeConfirm: (name: string) => msg`Remove ${{ name }}`,
  cancel: msg("Cancel"),
  removing: msg("Removing…"),
} as const;

/** The bot's settings, all stored as files in its folder. */
export function BotSettingsPanel({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const ids = useId();
  const soulAtom = botFileQuery({
    environmentId: bot.environmentId,
    input: { cwd: bot.workspaceRoot, relativePath: SOUL_FILE_NAME },
  });
  const soulRead = AsyncResult.getOrElse(useAtomValue(soulAtom), () => null);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: true });
  const [face, setFace] = useState<FaceSpec>(bot.file.face);
  const [name, setName] = useState(bot.file.name);
  const [model, setModel] = useState<ModelSelection | null>(bot.file.model);
  const [soul, setSoul] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const shownSoul = soul ?? soulRead?.contents ?? "";
  const dirty =
    face !== bot.file.face ||
    name.trim() !== bot.file.name ||
    model !== bot.file.model ||
    (soul !== null && soul !== soulRead?.contents);

  // Saving rewrites all of bot.json, so never over one that has not been read.
  const canSave = dirty && bot.loaded && !bot.broken;

  const modelPicker = {
    environmentId: bot.environmentId,
    value: model,
    fallback: defaultBotModel(bot.environmentId),
    onChange: setModel,
  };

  const save = async () => {
    if (!canSave || name.trim().length === 0) return;
    setState("saving");
    setError(null);
    try {
      if (soul !== null && soul !== soulRead?.contents) {
        await writeBotFile(bot.environmentId, bot.workspaceRoot, SOUL_FILE_NAME, soul);
        appAtomRegistry.refresh(soulAtom);
        setSoul(null);
      }
      await saveBotFile(bot, { ...bot.file, face, name: name.trim(), model });
      setState("saved");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setState("idle");
    }
  };

  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <Label>{m(BOT_SETTINGS_COPY.face)}</Label>
        <FacePicker value={face} onChange={setFace} nameHint={name} seedText={bot.file.id} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-name`}>{m(BOT_SETTINGS_COPY.name)}</Label>
        <Input
          id={`${ids}-name`}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label render={<span />}>{m(BOT_SETTINGS_COPY.model)}</Label>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <BotModelPicker {...modelPicker} />
          <BotModelOptions {...modelPicker} />
        </div>
        <p className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.modelHint)}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-soul`}>{m(BOT_SETTINGS_COPY.soul)}</Label>
        <Textarea
          id={`${ids}-soul`}
          rows={8}
          value={shownSoul}
          onChange={(event) => setSoul(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.soulHint)}</p>
      </div>
      <BotPermissions bot={bot} />
      <BotInstructionsUpdate bot={bot} />
      <div className="space-y-1.5">
        <Label>{m(BOT_SETTINGS_COPY.folder)}</Label>
        <p className="break-all font-mono text-xs text-muted-foreground">{bot.workspaceRoot}</p>
        <p className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.folderHint)}</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void openInEditor({
              environmentId: bot.environmentId,
              input: { cwd: bot.workspaceRoot, editor: "file-manager" },
            })
          }
        >
          <FolderOpenIcon />
          {m(BOT_SETTINGS_COPY.openFolder)}
        </Button>
      </div>
      <RemoveBotSection bot={bot} />
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
      {/* Reaches into the panel's padding, so nothing scrolls past below it. */}
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex items-center gap-2 border-t bg-background px-4 py-3">
        <Button size="sm" disabled={!canSave || state === "saving"} onClick={() => void save()}>
          {state === "saving" ? m(BOT_SETTINGS_COPY.saving) : m(BOT_SETTINGS_COPY.save)}
        </Button>
        {state === "saved" && !dirty ? (
          <span className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.saved)}</span>
        ) : null}
      </div>
    </section>
  );
}

function RemoveBotSection({ bot }: { readonly bot: PeepsBot }) {
  const m = useMessages();
  const navigate = useNavigate();
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: bot.environmentId, input: {} }),
    m,
  ).data?.tasks;
  const deleteTask = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    reportFailure: false,
  });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (cause: unknown) => {
    setError(
      cause instanceof Error ? cause.message : typeof cause === "string" ? cause : String(cause),
    );
    setBusy(false);
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    for (const task of (tasks ?? []).filter((entry) => entry.projectId === bot.projectId)) {
      const deleted = await deleteTask({
        environmentId: bot.environmentId,
        input: { id: task.id },
      });
      // A schedule left behind would keep firing at a project that no longer exists.
      if (deleted._tag === "Failure") return fail(squashAtomCommandFailure(deleted));
    }
    const removed = await removeBotProject(bot.environmentId, bot.projectId).then(
      () => null,
      (cause: unknown) => cause,
    );
    if (removed !== null) return fail(removed);
    void navigate({ to: "/bots" });
  };

  return (
    <div className="space-y-2 border-t pt-4">
      <p className="text-xs text-muted-foreground">
        {m(BOT_SETTINGS_COPY.removeHint(bot.file.name))}
      </p>
      {confirming ? (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}>
            {busy
              ? m(BOT_SETTINGS_COPY.removing)
              : m(BOT_SETTINGS_COPY.removeConfirm(bot.file.name))}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            {m(BOT_SETTINGS_COPY.cancel)}
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant="destructive-outline"
          disabled={tasks === undefined}
          onClick={() => setConfirming(true)}
        >
          {m(BOT_SETTINGS_COPY.remove)}
        </Button>
      )}
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
    </div>
  );
}
