// A system note in the timeline as an AI Elements Marker. Same props as
// components/chat/TimelineSystemDivider.tsx, which the app loads this file in place of (see ../swap.vite.ts).
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { Marker, MarkerContent, MarkerIcon } from "../ui/marker";

export * from "../../chat/TimelineSystemDivider";

export function TimelineSystemDivider(props: {
  readonly label: string;
  readonly detail?: ReactNode | null;
  readonly tone?: "neutral" | "danger";
  readonly icon?: LucideIcon;
  readonly showDetailSeparator?: boolean;
  readonly wrapDetail?: boolean;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}) {
  const Icon = props.icon;
  const content = (
    <MarkerContent
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5",
        props.wrapDetail && "flex-wrap justify-center",
      )}
    >
      {Icon ? (
        <MarkerIcon>
          <Icon />
        </MarkerIcon>
      ) : null}
      <span className="shrink-0 font-medium">{props.label}</span>
      {props.detail ? (
        <span
          className={cn(
            "min-w-0 opacity-70",
            typeof props.detail === "string" &&
              (props.wrapDetail ? "whitespace-pre-wrap wrap-anywhere" : "max-w-80 truncate"),
          )}
        >
          {props.showDetailSeparator === false ? null : "· "}
          {props.detail}
        </span>
      ) : null}
    </MarkerContent>
  );
  return (
    <Marker
      variant="separator"
      className={cn("py-2", props.tone === "danger" && "text-destructive")}
    >
      {props.onAction ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              aria-label={props.actionLabel}
              onClick={props.onAction}
              className="min-w-0 cursor-pointer rounded-full px-2 py-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30"
            />
          }
          label={props.actionLabel}
        >
          {content}
        </SharedTooltipTrigger>
      ) : (
        content
      )}
    </Marker>
  );
}
