// T3's WorkLog primitives drawn as AI Elements Trace lines. Inside a ThoughtLine step the row's icon
// becomes the step mark, and details open under a Trace rule. Same exports and props as
// components/chat/WorkLog.tsx, which the app loads this file in place of (see ../swap.vite.ts).
import {
  createContext,
  isValidElement,
  use,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";
import { ThoughtLineStepMark, useThoughtLineStep } from "../ThoughtLine";

export * from "../../chat/WorkLog";

const GroupedRows = createContext(false);
const InDetails = createContext(false);

export function WorkLogBlock({
  layout = "standalone",
  continues = false,
  children,
}: {
  layout?: "standalone" | "group-header" | "group-content";
  continues?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={
        continues || layout === "group-header"
          ? "pb-0"
          : layout === "group-content"
            ? "pb-1"
            : "pb-2"
      }
    >
      {children}
    </div>
  );
}

export function WorkLogList({ children }: { children: ReactNode }) {
  return (
    <GroupedRows value>
      <div className="flex min-w-0 flex-col gap-0.5">{children}</div>
    </GroupedRows>
  );
}

type RowContent = {
  icon?: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
  wrapLabel?: boolean;
};

const focusRingClassName =
  "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30";

type LineProps = Omit<ComponentProps<"div">, "className" | "style" | "children">;

// T3 marks a failed call's icon as an image named for the failure.
const iconSaysFailed = (icon: ReactNode) =>
  isValidElement<{ role?: string }>(icon) && icon.props.role === "img";

function WorkLogLine({ icon, label, trailing, wrapLabel, ...lineProps }: RowContent & LineProps) {
  const step = useThoughtLineStep();
  const inDetails = use(InDetails);
  const mark =
    step !== null && !inDetails && icon ? (iconSaysFailed(icon) ? "failed" : step) : null;
  return (
    <div
      {...lineProps}
      data-slot="trace-line"
      className={cn(
        "flex min-h-6 min-w-0 gap-2 leading-relaxed text-muted-foreground transition-colors select-none [&_*]:select-none",
        "text-sm",
        wrapLabel ? "items-start" : "items-center",
        lineProps.role === "button" && focusRingClassName,
        "in-[button:hover]:text-foreground in-[[role=button]:hover]:text-foreground",
      )}
    >
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        {mark ? (
          <span className="flex h-lh w-3.5 shrink-0 items-center justify-center">
            <ThoughtLineStepMark state={mark} />
          </span>
        ) : icon ? (
          <span
            data-slot="trace-icon"
            className="relative flex h-lh w-4 shrink-0 items-center justify-center [&_svg:not([class*='size-3'])]:size-3.5"
          >
            {icon}
          </span>
        ) : null}
        <div
          className={cn(
            "min-w-0 flex-1",
            mark === "done" && "opacity-75",
            !wrapLabel && "truncate [&_*]:whitespace-nowrap",
          )}
        >
          {label}
        </div>
      </div>
      {trailing}
    </div>
  );
}

function useRowClassName(interactive: boolean, focusable = interactive) {
  const grouped = use(GroupedRows);
  return cn(
    "group/timeline-row relative w-full min-w-0 rounded-sm px-0.5 text-left",
    grouped ? "py-0" : "py-0.5",
    interactive && "cursor-pointer",
    focusable && focusRingClassName,
  );
}

export function WorkLogButton({
  icon,
  label,
  trailing,
  wrapLabel = false,
  ...buttonProps
}: RowContent & Omit<ComponentProps<"button">, "className" | "style" | "children">) {
  const className = useRowClassName(true);
  return (
    <button {...buttonProps} type="button" className={className}>
      <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
    </button>
  );
}

type RowProps = Omit<ComponentProps<"div">, "className" | "style"> & {
  toggle?: LineProps | undefined;
};

export function WorkLogRow({
  icon,
  label,
  trailing,
  wrapLabel = false,
  toggle,
  children,
  ...rowProps
}: RowContent & RowProps) {
  const className = useRowClassName(rowProps.onClick !== undefined, false);
  const detailsId = useId();
  return (
    <div {...rowProps} className={className}>
      <WorkLogLine
        aria-controls={toggle ? detailsId : undefined}
        {...toggle}
        icon={icon}
        label={label}
        trailing={trailing}
        wrapLabel={wrapLabel}
      />
      {toggle ? <div id={detailsId}>{children}</div> : children}
    </div>
  );
}

const LIVE_EDGE_PX = 4;

export function WorkLogDetails({
  children,
  kind = "text",
  followLive = false,
}: {
  children: ReactNode;
  kind?: "text" | "panel" | "compact-panel" | "media";
  followLive?: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const atLiveEdgeRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pins the scroller's scrollTop to the bottom after each commit while following live output
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (followLive && atLiveEdgeRef.current && scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  });
  return (
    <InDetails value>
      <div
        ref={scrollerRef}
        data-slot="trace-collapsible-content-inner"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX;
        }}
        className={cn(
          "ms-[calc(--spacing(2)-1px)] min-w-0 cursor-auto border-s ps-3.75 pe-1 wrap-break-word text-muted-foreground",
          kind === "text"
            ? "mt-1 mb-1.5 flex max-h-96 flex-col gap-3 overflow-auto py-1 text-sm select-text"
            : kind === "panel"
              ? "mt-1.5 mb-1.5 pb-1"
              : kind === "compact-panel"
                ? "my-1"
                : "mt-1.5 mb-1",
        )}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </InDetails>
  );
}
