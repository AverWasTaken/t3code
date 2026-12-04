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
import type { LiveThoughtRow, PeepsWorkingRow } from "../LiveLine";
import {
  ReasoningHead,
  reasoningTiming,
  ThoughtLineTimer,
  useReasoningStreaming,
} from "../Reasoning";
import { ThoughtLineHead, ThoughtLineStep, ThoughtLineSteps } from "../ThoughtLine";

export * from "../../chat/TimelineWorkGroupRows";

/** What the turn's line says while the model thinks, or null when it is not thinking. */
function useThinkingPhase(thought: LiveThoughtRow | undefined, fallbackStartIso: string | null) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const { liveAnswerPreview, providerStartingLabel } = use(TimelineRowActivityCtx);
  if (thought === undefined) return null;
  if (thought.kind === "work-live") {
    return {
      label: gt`Thinking…`,
      startIso: reasoningTiming(thought.entry).startIso,
      groupId: thought.groupId,
      expanded: thought.expanded,
    };
  }
  // An approval waiting means nothing is thinking.
  if (ctx.pendingApprovals.size > 0) return null;
  return {
    label:
      (providerStartingLabel === null ? null : m(providerStartingLabel)) ??
      thought.label ??
      liveAnswerPreview ??
      gt`Thinking…`,
    startIso: thought.createdAt ?? fallbackStartIso,
    groupId: undefined,
    expanded: false,
  };
}

/**
 * The running turn's one line: "Thinking… 3s" while the model thinks, else "Working for 12s",
 * crossfading in place. The thinking row under it is folded in by ../LiveLine.ts.
 */
export function WorkingTimelineRow({ row }: { row: PeepsWorkingRow }) {
  const ctx = use(TimelineRowCtx);
  const { isCompacting, isPreparingWorktree, backgroundWorktreeSetup, providerStarting } =
    use(TimelineRowActivityCtx);
  const compacting = row.compacting === true || isCompacting;
  const thinking = useThinkingPhase(
    isPreparingWorktree || compacting ? undefined : row.peepsThought,
    row.createdAt,
  );
  // The background setup chip lives in upstream's row.
  if (backgroundWorktreeSetup) return <Upstream.WorkingTimelineRow row={row} />;
  const workingLabel = isPreparingWorktree ? (
    <T>Setting up worktree…</T>
  ) : compacting ? (
    <T>Compacting for</T>
  ) : row.createdAt ? (
    <T>Working for</T>
  ) : (
    <T>Working…</T>
  );
  const workingTimer =
    !isPreparingWorktree && row.createdAt ? <ThoughtLineTimer startIso={row.createdAt} /> : null;
  const thinkingGroupId = thinking?.groupId;
  return (
    <div className="border-b border-border/60 pb-2 pt-1">
      <ThoughtLineHead
        working
        label={null}
        doneLabel={null}
        phase={thinking ? "thinking" : "working"}
        phases={{
          working: { label: workingLabel, timer: workingTimer },
          thinking: {
            label: thinking?.label ?? <T>Thinking…</T>,
            timer: thinking?.startIso ? <ThoughtLineTimer startIso={thinking.startIso} /> : null,
          },
        }}
        glyph={
          compacting ? (
            <Minimize2Icon />
          ) : thinking && providerStarting !== null ? (
            <ProviderStartingIcon
              environmentId={ctx.activeThreadEnvironmentId ?? null}
              instanceId={providerStarting.instanceId}
              driver={providerStarting.driver}
            />
          ) : undefined
        }
        {...(thinkingGroupId === undefined
          ? {}
          : {
              open: thinking?.expanded === true,
              onOpenChange: () => ctx.onToggleWorkGroup(thinkingGroupId, row.id),
            })}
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
      timer={row.createdAt ? <ThoughtLineTimer startIso={row.createdAt} /> : null}
      glyph={
        providerStarting === null ? undefined : (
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
