import type { RuntimeMode } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { runtimeModeConfig } from "~/components/chat/runtimeModeConfig";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

import { CAREFUL_MODE } from "./botTasks";

const MODE_COPY = {
  careful: msg({ context: "permission mode: the bot asks first" })`Careful`,
  inChat: msg("The chat calls this mode Supervised."),
  label: msg("Permissions"),
} as const;

/** T3's permission modes; the one that asks first is called Careful on bot screens. */
export function useBotModeLabel(): (mode: RuntimeMode) => string {
  const m = useMessages();
  return (mode) => m(mode === CAREFUL_MODE ? MODE_COPY.careful : runtimeModeConfig[mode].label);
}

export function BotModeSelect({
  value,
  modes,
  disabled = false,
  onChange,
}: {
  readonly value: RuntimeMode;
  readonly modes: readonly RuntimeMode[];
  readonly disabled?: boolean;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const m = useMessages();
  const label = useBotModeLabel();
  const shown = modes.includes(value) ? modes : [value, ...modes];
  return (
    <div className="space-y-1.5">
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next as RuntimeMode);
        }}
      >
        <SelectTrigger size="sm" aria-label={m(MODE_COPY.label)}>
          <SelectValue>{() => label(value)}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {shown.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {label(mode)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <p className="text-xs text-muted-foreground">
        {m(runtimeModeConfig[value].description)}
        {value === CAREFUL_MODE ? ` ${m(MODE_COPY.inChat)}` : null}
      </p>
    </div>
  );
}
