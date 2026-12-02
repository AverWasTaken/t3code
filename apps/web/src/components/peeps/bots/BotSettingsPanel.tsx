import { useAtomValue } from "@effect/atom-react";
import type { ModelSelection } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { FolderOpenIcon } from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { useId, useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";

import { FacePicker } from "../faces/FacePicker";
import type { FaceSpec } from "../faces/faceSpec";
import { BotModelPicker } from "./BotModelPicker";
import { SOUL_FILE_NAME } from "./botFiles";
import { botFileQuery, type PeepsBot } from "./botState";
import { defaultBotModel, saveBotFile, writeBotFile } from "./createBot";

export const BOT_SETTINGS_COPY = {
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

  const save = async () => {
    if (!dirty || name.trim().length === 0) return;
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
        <Label htmlFor={`${ids}-soul`}>{m(BOT_SETTINGS_COPY.soul)}</Label>
        <Textarea
          id={`${ids}-soul`}
          rows={8}
          value={shownSoul}
          onChange={(event) => setSoul(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.soulHint)}</p>
      </div>
      <div className="space-y-1.5">
        <Label>{m(BOT_SETTINGS_COPY.model)}</Label>
        <BotModelPicker
          environmentId={bot.environmentId}
          value={model}
          fallback={defaultBotModel(bot.environmentId)}
          onChange={setModel}
        />
        <p className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.modelHint)}</p>
      </div>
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
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
      <div className="sticky bottom-0 flex items-center gap-2 bg-background py-2">
        <Button size="sm" disabled={!dirty || state === "saving"} onClick={() => void save()}>
          {state === "saving" ? m(BOT_SETTINGS_COPY.saving) : m(BOT_SETTINGS_COPY.save)}
        </Button>
        {state === "saved" && !dirty ? (
          <span className="text-xs text-muted-foreground">{m(BOT_SETTINGS_COPY.saved)}</span>
        ) : null}
      </div>
    </section>
  );
}
