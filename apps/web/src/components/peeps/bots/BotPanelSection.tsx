import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** A part of the bot's panel that stays folded until it is used. Folding keeps what was typed. */
export function BotPanelSection({
  title,
  status,
  open,
  onOpenChange,
  children,
}: {
  readonly title: string;
  /** Said beside the title, such as "Off". */
  readonly status?: string | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible
      render={<section className="border-t pt-2" />}
      open={open}
      onOpenChange={onOpenChange}
    >
      <h2 className="text-sm font-medium">
        <CollapsibleTrigger
          className={`group flex min-h-11 w-full items-center gap-2 rounded-md text-start ${FOCUS_RING}`}
        >
          <ChevronDownIcon className="size-3.5 shrink-0 -rotate-90 text-muted-foreground group-data-panel-open:rotate-0" />
          <span className="min-w-0 flex-1">{title}</span>{" "}
          {status === undefined ? null : (
            <span className="shrink-0 text-xs font-normal text-muted-foreground">{status}</span>
          )}
        </CollapsibleTrigger>
      </h2>
      <CollapsiblePanel keepMounted>
        <div className="space-y-3 pt-1 pb-2">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Rarely needed settings, folded. */
export function BotAdvanced({
  label,
  children,
  ...state
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Collapsible {...state}>
      <CollapsibleTrigger
        className={`group flex min-h-7 items-center gap-1 rounded-md text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 ${FOCUS_RING}`}
      >
        <ChevronDownIcon className="size-3.5 -rotate-90 group-data-panel-open:rotate-0" />
        {label}
      </CollapsibleTrigger>
      <CollapsiblePanel keepMounted>
        <div className="space-y-3 pt-2">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
