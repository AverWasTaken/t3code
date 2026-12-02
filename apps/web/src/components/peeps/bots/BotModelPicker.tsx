import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";

import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../../modelSelection";
import { providerInstanceEntriesFor } from "../../../providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import { ProviderModelPicker } from "../../chat/ProviderModelPicker";
import { getTraitsSectionVisibility, TraitsPicker } from "../../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../settings/settingsLayout";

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

/** Whether the chosen model has an effort, thinking, or other option to set. */
export function useBotModelHasOptions(
  props: Pick<BotModelProps, "environmentId" | "value" | "fallback">,
): boolean {
  const { shown, entry, options } = useBotModelChoice(props);
  if (shown === null || entry === undefined) return false;
  return getTraitsSectionVisibility({
    provider: entry.driverKind,
    models: entry.models,
    model: shown.model,
    modelOptions: options,
    allowPromptInjectedEffort: false,
    includePlanAgent: selectsPlanAgent(options),
  }).hasAnyControls;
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
