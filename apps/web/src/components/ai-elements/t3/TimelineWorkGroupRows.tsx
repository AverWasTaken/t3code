// The work log of a turn as a React Bits ThoughtLine: "Working for", "Thinking" and a finished group's
// summary are its line, the calls and thoughts inside are its steps. Everything else is upstream's
// TimelineWorkGroupRows, which the app loads this file in place of (see ../swap.vite.ts).
import { T, useGT, useMessages } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { use } from "react";

import { tickTextContent } from "~/lib/tickTextContent";
import { ProviderStartingIcon } from "../../chat/ProviderStartingIcon";
import { TimelineRowTimestamp } from "../../chat/TimelineRowParts";
import * as Upstream from "../../chat/TimelineWorkGroupRows";
import { formatWorkingTimerNow } from "../../chat/TimelineWorkGroupRows.logic";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRow,
} from "../../chat/timelineRowContext";
import { ThoughtLineHead, ThoughtLineStep, ThoughtLineSteps } from "../ThoughtLine";

export * from "../../chat/TimelineWorkGroupRows";

function Timer({ createdAt }: { createdAt: string }) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  return (
    <span
      ref={tickTextContent(() => formatWorkingTimerNow(createdAt, activeThreadEnvironmentId), true)}
    />
  );
}

export function WorkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const { isCompacting, isPreparingWorktree, backgroundWorktreeSetup } =
    use(TimelineRowActivityCtx);
  // The background setup chip lives in upstream's row.
  if (backgroundWorktreeSetup) return <Upstream.WorkingTimelineRow row={row} />;
  const compacting = row.compacting === true || isCompacting;
  const label = isPreparingWorktree ? (
    <T>Setting up worktree…</T>
  ) : compacting ? (
    <T>Compacting for</T>
  ) : row.createdAt ? (
    <T>Working for</T>
  ) : (
    <T>Working…</T>
  );
  return (
    <div className="border-b border-border/60 pb-2 pt-1 ps-1">
      <ThoughtLineHead
        working
        label={label}
        doneLabel={label}
        glyph={compacting ? <Minimize2Icon /> : "brain"}
        timer={!isPreparingWorktree && row.createdAt ? <Timer createdAt={row.createdAt} /> : null}
      />
    </div>
  );
}

export function ThinkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "thinking" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const {
    isCompacting,
    isPreparingWorktree,
    liveAnswerPreview,
    providerStartingLabel,
    providerStarting,
  } = use(TimelineRowActivityCtx);
  if (isPreparingWorktree || isCompacting) return <Upstream.ThinkingTimelineRow row={row} />;
  // A failed group keeps this disclosure while an approval waits, but nothing is thinking then.
  const live = ctx.pendingApprovals.size === 0;
  const label =
    (providerStartingLabel === null ? null : m(providerStartingLabel)) ??
    row.label ??
    liveAnswerPreview ??
    gt`Thinking`;
  const { groupId } = row;
  return (
    <ThoughtLineHead
      working={live}
      label={label}
      doneLabel={label}
      accessibleLabel={typeof label === "string" ? label : undefined}
      glyph={
        providerStarting === null ? (
          "brain"
        ) : (
          <ProviderStartingIcon
            environmentId={ctx.activeThreadEnvironmentId ?? null}
            instanceId={providerStarting.instanceId}
            driver={providerStarting.driver}
          />
        )
      }
      {...(groupId === undefined
        ? {}
        : {
            open: row.expanded === true,
            onOpenChange: () => ctx.onToggleWorkGroup(groupId, row.id),
          })}
    />
  );
}

export function WorkGroupToggleTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-toggle" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  return (
    <ThoughtLineHead
      working={false}
      label={row.summary}
      doneLabel={row.summary}
      accessibleLabel={
        row.hasFailure ? gt`${{ label: row.summary }}, tool call failed` : row.summary
      }
      tone={row.hasFailure ? "destructive" : "default"}
      open={row.expanded}
      onOpenChange={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
      trailing={
        <TimelineRowTimestamp
          createdAt={row.createdAt}
          timestampFormat={ctx.timestampFormat}
          className="ms-auto"
        />
      }
      className="group/timeline-row"
    />
  );
}

export function WorkGroupSection(props: Parameters<typeof Upstream.WorkGroupSection>[0]) {
  if (!props.isExpandedToolGroup) return <Upstream.WorkGroupSection {...props} />;
  return (
    <ThoughtLineSteps>
      <ThoughtLineStep state="done">
        <Upstream.WorkGroupSection {...props} />
      </ThoughtLineStep>
    </ThoughtLineSteps>
  );
}

export function LiveWorkEntryTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-live" }>;
}) {
  return (
    <ThoughtLineSteps>
      <ThoughtLineStep state={row.active ? "current" : "done"}>
        <Upstream.LiveWorkEntryTimelineRow row={row} />
      </ThoughtLineStep>
    </ThoughtLineSteps>
  );
}
