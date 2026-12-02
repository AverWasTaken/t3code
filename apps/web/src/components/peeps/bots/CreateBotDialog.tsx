import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Atom } from "effect/reactivity";

import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Dialog } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import {
  WizardFooter,
  WizardHeader,
  WizardPanel,
  WizardPopup,
  WizardSteps,
} from "~/components/ui/wizard";

import { BotFace } from "../faces/BotFace";
import { FacePicker } from "../faces/FacePicker";
import { randomFaceSpec, type FaceSpec } from "../faces/faceSpec";
import { BotModelOptions, BotModelPicker, useBotModelHasOptions } from "./BotModelPicker";
import { BOT_TEMPLATES, type BotTemplate } from "./botTemplates";
import { createBot, defaultBotModel } from "./createBot";

const CREATE_BOT_COPY = {
  title: msg("New bot"),
  steps: [
    msg({ context: "create-bot step: pick the bot's face" })`Face`,
    msg({ context: "create-bot step: name the bot" })`Name`,
    msg({ context: "create-bot step: say what the bot is for" })`Job`,
  ],
  faceHint: msg("Keep this face, pick another, or shuffle for new ones."),
  nameLabel: msg("What should we call it?"),
  nameHint: msg("You can change it later."),
  purposeLabel: msg("What is it for?"),
  purposePlaceholder: msg(
    "For example: keep an eye on my pull requests and tell me what needs a review.",
  ),
  purposeHint: msg("One or two sentences. The bot reads this every time it starts work."),
  templatesLabel: msg("Or start from a ready-made bot"),
  advanced: msg({ context: "section with more model settings" })`Advanced`,
  machineLabel: msg("Runs on"),
  modelLabel: msg("Model"),
  optionsLabel: msg("Model options"),
  back: msg("Back"),
  next: msg("Next"),
  create: msg("Create bot"),
  creating: msg("Creating…"),
  noMachine: msg("Connect a machine before creating a bot."),
} as const;

const requestAtom = Atom.make<{ readonly environmentId: EnvironmentId | null } | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("peeps:create-bot"),
);

/** Opens the create-bot dialog, on `environmentId` when given, else on this machine. */
export function openCreateBot(environmentId: EnvironmentId | null = null): void {
  appAtomRegistry.set(requestAtom, { environmentId });
}

const close = () => appAtomRegistry.set(requestAtom, null);

const hostsAtom = Atom.make<readonly string[]>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("peeps:create-bot-hosts"),
);

/**
 * The sidebar and the Bots page both mount a host, because on small screens the sidebar can be
 * closed. Only the first mounted host shows the dialog.
 */
export function CreateBotDialogHost() {
  const id = useId();
  const request = useAtomValue(requestAtom);
  const hosts = useAtomValue(hostsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this host so only one renders the dialog
  useEffect(() => {
    appAtomRegistry.set(hostsAtom, [...appAtomRegistry.get(hostsAtom), id]);
    return () =>
      appAtomRegistry.set(
        hostsAtom,
        appAtomRegistry.get(hostsAtom).filter((entry) => entry !== id),
      );
  }, [id]);
  if (request === null || hosts[0] !== id) return null;
  return <CreateBotDialog requested={request.environmentId} />;
}

type Step = 0 | 1 | 2;

function CreateBotDialog({ requested }: { readonly requested: EnvironmentId | null }) {
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const ids = useId();
  const connected = useConnectedEnvironmentIds();
  const identities = useEnvironmentIdentities();
  const primary = usePrimaryEnvironmentId();
  const machines = identities.filter((identity) => connected.includes(identity.environmentId));
  const [seedText] = useState(() => randomUUID());
  const [step, setStep] = useState<Step>(0);
  const [face, setFace] = useState<FaceSpec>(() => randomFaceSpec(seedText));
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [template, setTemplate] = useState<BotTemplate | null>(null);
  const [pickedMachine, setPickedMachine] = useState<EnvironmentId | null>(requested);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const machine =
    machines.find((entry) => entry.environmentId === pickedMachine)?.environmentId ??
    machines.find((entry) => entry.environmentId === primary)?.environmentId ??
    machines[0]?.environmentId ??
    null;
  const trimmedName = name.trim();
  const canCreate = machine !== null && trimmedName.length > 0 && purpose.trim().length > 0;

  const chooseTemplate = (next: BotTemplate | null) => {
    setTemplate(next);
    if (next === null) return;
    setPurpose(next.purpose);
    if (trimmedName.length === 0) setName(next.suggestedName);
  };

  const submit = async () => {
    if (!canCreate || machine === null || creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createBot({
        id: seedText,
        environmentId: machine,
        name: trimmedName,
        purpose: purpose.trim(),
        face,
        model,
        template,
      });
      close();
      void navigate({
        to: "/bots/$environmentId/$projectId",
        params: { environmentId: created.environmentId, projectId: created.projectId },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setCreating(false);
    }
  };

  const steps = CREATE_BOT_COPY.steps.map((label) => m(label));
  // With a single template its blurb is always shown; with several, the chosen one's.
  const describedTemplate =
    template ?? (BOT_TEMPLATES.length === 1 ? (BOT_TEMPLATES[0] ?? null) : null);
  return (
    <Dialog open onOpenChange={(open) => (open || creating ? undefined : close())}>
      <WizardPopup>
        <WizardHeader title={m(CREATE_BOT_COPY.title)}>
          <WizardSteps
            steps={steps}
            currentStep={step}
            summaries={[null, trimmedName || null, null]}
            isStepDisabled={(index) => index > step || creating}
            onStepChange={(index) => setStep(index as Step)}
          />
        </WizardHeader>
        <WizardPanel>
          {machine === null ? (
            <p className="text-sm text-muted-foreground">{m(CREATE_BOT_COPY.noMachine)}</p>
          ) : step === 0 ? (
            <section className="space-y-3">
              <p className="text-sm text-muted-foreground">{m(CREATE_BOT_COPY.faceHint)}</p>
              <FacePicker value={face} onChange={setFace} nameHint={name} seedText={seedText} />
            </section>
          ) : step === 1 ? (
            <section className="flex items-center gap-4">
              <BotFace spec={face} size={72} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor={`${ids}-name`}>{m(CREATE_BOT_COPY.nameLabel)}</Label>
                <Input
                  id={`${ids}-name`}
                  value={name}
                  maxLength={80}
                  autoFocus
                  placeholder={
                    template?.suggestedName ?? gt({ context: "example bot name" })`Sunny`
                  }
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    if (trimmedName.length === 0) return;
                    // Otherwise the same key press types a blank line into the next step's field.
                    event.preventDefault();
                    setStep(2);
                  }}
                />
                <p className="text-xs text-muted-foreground">{m(CREATE_BOT_COPY.nameHint)}</p>
              </div>
            </section>
          ) : (
            <section className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-purpose`}>{m(CREATE_BOT_COPY.purposeLabel)}</Label>
                <Textarea
                  id={`${ids}-purpose`}
                  value={purpose}
                  rows={3}
                  autoFocus
                  placeholder={m(CREATE_BOT_COPY.purposePlaceholder)}
                  onChange={(event) => {
                    setPurpose(event.target.value);
                    if (template !== null && event.target.value !== template.purpose)
                      setTemplate(null);
                  }}
                />
                <p className="text-xs text-muted-foreground">{m(CREATE_BOT_COPY.purposeHint)}</p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {m(CREATE_BOT_COPY.templatesLabel)}
                </p>
                <div className="flex flex-wrap gap-2">
                  {BOT_TEMPLATES.map((entry) => (
                    <Button
                      key={entry.id}
                      size="sm"
                      variant={template?.id === entry.id ? "secondary" : "outline"}
                      aria-pressed={template?.id === entry.id}
                      aria-describedby={
                        describedTemplate?.id === entry.id ? `${ids}-template-blurb` : undefined
                      }
                      onClick={() => chooseTemplate(template?.id === entry.id ? null : entry)}
                    >
                      {m(entry.title)}
                    </Button>
                  ))}
                </div>
                {describedTemplate === null ? null : (
                  <p id={`${ids}-template-blurb`} className="text-xs text-muted-foreground">
                    {m(describedTemplate.blurb)}
                  </p>
                )}
              </div>
              <BotModelFields
                machine={machine}
                machines={machines}
                model={model}
                onMachineChange={(next) => {
                  setPickedMachine(next);
                  // Another machine may not have that model, so it starts from its own default.
                  setModel(null);
                }}
                onModelChange={setModel}
              />
              {error === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                  {error}
                </p>
              )}
            </section>
          )}
        </WizardPanel>
        <WizardFooter>
          {step > 0 ? (
            <Button
              variant="outline"
              disabled={creating}
              onClick={() => setStep((step - 1) as Step)}
            >
              {m(CREATE_BOT_COPY.back)}
            </Button>
          ) : null}
          {step < 2 ? (
            <Button
              disabled={machine === null || (step === 1 && trimmedName.length === 0)}
              onClick={() => setStep((step + 1) as Step)}
            >
              {m(CREATE_BOT_COPY.next)}
            </Button>
          ) : (
            <Button disabled={!canCreate || creating} onClick={() => void submit()}>
              {creating ? m(CREATE_BOT_COPY.creating) : m(CREATE_BOT_COPY.create)}
            </Button>
          )}
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}

function BotModelFields({
  machine,
  machines,
  model,
  onMachineChange,
  onModelChange,
}: {
  readonly machine: EnvironmentId;
  readonly machines: readonly { readonly environmentId: EnvironmentId; readonly label: string }[];
  readonly model: ModelSelection | null;
  readonly onMachineChange: (machine: EnvironmentId) => void;
  readonly onModelChange: (model: ModelSelection) => void;
}) {
  const m = useMessages();
  const picker = {
    environmentId: machine,
    value: model,
    fallback: defaultBotModel(machine),
    onChange: onModelChange,
  };
  const hasOptions = useBotModelHasOptions(picker);
  return (
    <>
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        {machines.length > 1 ? (
          <div className="w-full min-w-0 space-y-1.5 sm:w-auto">
            <Label render={<span />}>{m(CREATE_BOT_COPY.machineLabel)}</Label>
            <Select
              value={machine}
              onValueChange={(value) => {
                if (value !== null) onMachineChange(value as EnvironmentId);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={m(CREATE_BOT_COPY.machineLabel)}
              >
                <SelectValue>
                  {machines.find((entry) => entry.environmentId === machine)?.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {machines.map((entry) => (
                  <SelectItem key={entry.environmentId} value={entry.environmentId}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
        <div className="min-w-0 space-y-1.5">
          <Label render={<span />}>{m(CREATE_BOT_COPY.modelLabel)}</Label>
          <div className="flex min-w-0">
            <BotModelPicker key={machine} {...picker} />
          </div>
        </div>
      </div>
      {hasOptions ? (
        <Collapsible>
          <CollapsibleTrigger className="group/advanced inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ChevronDownIcon className="size-3.5 transition-transform group-data-panel-open/advanced:rotate-180" />
            {m(CREATE_BOT_COPY.advanced)}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="space-y-1.5 pt-3">
              <Label render={<span />}>{m(CREATE_BOT_COPY.optionsLabel)}</Label>
              <div className="flex min-w-0">
                <BotModelOptions key={machine} {...picker} />
              </div>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </>
  );
}
