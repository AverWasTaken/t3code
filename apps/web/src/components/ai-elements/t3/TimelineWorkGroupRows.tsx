// The work log of a turn as a React Bits ThoughtLine: "Working for", "Thinking…" and a finished group's
// summary are its line, the calls inside are its steps, and the model's reasoning is its own line with
// the text under it (../Reasoning.tsx), never a step. Everything else is upstream's
// TimelineWorkGroupRows, which the app loads this file in place of (see ../swap.vite.ts).
import { T, useGT, useMessages } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { use } from "react";

import { ProviderStartingIcon } from "../../chat/ProviderStartingIcon";
import { TimelineRowTimestamp } from "../../chat/TimelineRowParts";
import * as Upstream from "../../chat/TimelineWorkGroupRows";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRow,
} from "../../chat/timelineRowContext";
import { ReasoningHead, ThoughtLineTimer, useReasoningStreaming } from "../Reasoning";
import { ThoughtLineHead, ThoughtLineStep, ThoughtLineSteps } from "../ThoughtLine";

export * from "../../chat/TimelineWorkGroupRows";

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
        glyph={compacting ? <Minimize2Icon /> : "sparkle"}
        timer={
          !isPreparingWorktree && row.createdAt ? (
            <ThoughtLineTimer startIso={row.createdAt} />
          ) : null
        }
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
    gt`Thinking…`;
  const { groupId } = row;
  return (
    <ThoughtLineHead
      working={live}
      label={label}
      doneLabel={label}
      accessibleLabel={typeof label === "string" ? label : undefined}
      glyph={
        providerStarting === null ? (
          "sparkle"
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
  // A group of only reasoning reads as one thought, not as "Thinking" frozen in the past.
  const summary =
    row.summaryKind === "reasoning" && row.hiddenCount === 1
      ? gt({ context: "noun, a reasoning step" })`Thought`
      : row.summary;
  return (
    <ThoughtLineHead
      working={false}
      label={summary}
      doneLabel={summary}
      accessibleLabel={row.hasFailure ? gt`${{ label: summary }}, tool call failed` : summary}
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
  if (row.entry.itemType === "reasoning") return <LiveReasoningRow row={row} />;
  // Upstream puts the latest thought above the running call; here thinking is never a step.
  const { thought: _thought, ...call } = row;
  return (
    <ThoughtLineSteps>
      <ThoughtLineStep state={row.active ? "current" : "done"}>
        <Upstream.LiveWorkEntryTimelineRow row={call} />
      </ThoughtLineStep>
    </ThoughtLineSteps>
  );
}

function LiveReasoningRow({ row }: { row: Extract<TimelineRow, { kind: "work-live" }> }) {
  const ctx = use(TimelineRowCtx);
  const streaming = useReasoningStreaming(row.entry);
  return (
    <ReasoningHead
      entry={row.entry}
      working={streaming}
      open={row.expanded}
      onOpenChange={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    />
  );
}
