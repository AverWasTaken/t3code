import { useAtomValue } from "@effect/atom-react";
import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { ProviderDriverKind, type EnvironmentId, type ModelSelection } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";

import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../../modelSelection";
import { providerInstanceEntriesFor } from "../../../providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import { ProviderModelPicker } from "../../chat/ProviderModelPicker";
import { TraitsPicker, useTraitsSelection } from "../../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../settings/settingsLayout";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";

interface BotModelProps {
  readonly environmentId: EnvironmentId;
  readonly value: ModelSelection | null;
  readonly fallback: ModelSelection | null;
  readonly disabled?: boolean;
  readonly onChange: (selection: ModelSelection) => void;
}

function useBotModelChoice({
  environmentId,
  value,
  fallback,
}: Pick<BotModelProps, "environmentId" | "value" | "fallback">) {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, null);
  const shown =
    value ??
    fallback ??
    (instanceEntries[0]
      ? {
          instanceId: instanceEntries[0].instanceId,
          model: instanceEntries[0].models[0]?.slug ?? "",
        }
      : null);
  const entry = instanceEntries.find((candidate) => candidate.instanceId === shown?.instanceId);
  const options = shown !== null && "options" in shown ? (shown.options ?? []) : [];
  return { settings, providers, instanceEntries, shown, entry, options };
}

/** T3's own model picker, for the model a bot chats and runs its schedules with. */
export function BotModelPicker(props: BotModelProps) {
  const { settings, providers, instanceEntries, shown } = useBotModelChoice(props);
  if (shown === null) return null;
  return (
    <ProviderModelPicker
      environmentId={props.environmentId}
      activeInstanceId={shown.instanceId}
      model={shown.model}
      lockedProvider={null}
      instanceEntries={instanceEntries}
      modelOptionsByInstance={getCustomModelOptionsByInstance(
        settings,
        providers,
        shown.instanceId,
        shown.model,
      )}
      isComposerOwned={false}
      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      onInstanceModelChange={(instanceId, model) =>
        props.onChange(createModelSelection(instanceId, model))
      }
    />
  );
}

/** Only the chosen model's effort, under its own label. Nothing for a model without one. */
export function BotEffortField(props: BotModelProps & { readonly label: string }) {
  const { shown, entry, options } = useBotModelChoice(props);
  const traits = useTraitsSelection({
    provider: entry?.driverKind ?? ProviderDriverKind.make("none"),
    models: entry?.models ?? [],
    model: shown?.model,
    modelOptions: options,
    allowPromptInjectedEffort: false,
    includePlanAgent: selectsPlanAgent(options),
    onModelOptionsChange: (next) => {
      if (shown !== null) {
        props.onChange(createModelSelection(shown.instanceId, shown.model, next));
      }
    },
  });
  const effort = traits.selectDescriptors.find(isReasoningSelect);
  const choices = effort === undefined ? [] : selectableProviderOptionChoices(effort);
  if (effort === undefined || traits.modelIsUnavailable || choices.length === 0) return null;
  const value = traits.selectValue(effort);
  return (
    <div className="min-w-0 space-y-1.5">
      <Label render={<span />}>{props.label}</Label>
      <Select
        value={value}
        onValueChange={(next) => {
          if (next !== null) traits.changeSelect(effort, next);
        }}
      >
        <SelectTrigger size="sm" className="w-36" aria-label={props.label}>
          <SelectValue>{traits.currentLabel(effort)}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {choices.map((choice) => (
            <SelectItem key={choice.id} value={choice.id}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

/** The chosen model's effort, thinking, and other options. Shows nothing when it has none. */
export function BotModelOptions(props: BotModelProps) {
  const { shown, entry, options } = useBotModelChoice(props);
  if (shown === null || entry === undefined) return null;
  return (
    <TraitsPicker
      provider={entry.driverKind}
      models={entry.models}
      model={shown.model}
      modelOptions={options}
      allowPromptInjectedEffort={false}
      includePlanAgent={selectsPlanAgent(options)}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
      onModelOptionsChange={(next) =>
        props.onChange(createModelSelection(shown.instanceId, shown.model, next))
      }
    />
  );
}
