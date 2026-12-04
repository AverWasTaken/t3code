// The work log of a turn as a React Bits ThoughtLine: "Working for", "Thinking…" and a finished group's
// summary are its line, the calls inside are its steps, and the model's reasoning is its own line with
// the text under it (../Reasoning.tsx), never a step. Everything else is upstream's
// TimelineWorkGroupRows, which the app loads this file in place of (see ../swap.vite.ts).
import { T, useGT, useMessages } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { use, type ReactNode } from "react";

import { ProviderStartingIcon } from "../../chat/ProviderStartingIcon";
import { TimelineRowTimestamp } from "../../chat/TimelineRowParts";
import * as Upstream from "../../chat/TimelineWorkGroupRows";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRow,
} from "../../chat/timelineRowContext";
import type { LiveThoughtRow, PeepsWorkingRow } from "../LiveLine";
import { countlessKey, liveToolLabel } from "../liveTools";
import { workEntryDisplayIndicatesToolFailure } from "../../../session-logic";
import {
  ReasoningHead,
  reasoningTiming,
  ThoughtLineTimer,
  useReasoningStreaming,
} from "../Reasoning";
import { ThoughtLineHead, ThoughtLineStep, ThoughtLineSteps } from "../ThoughtLine";

export * from "../../chat/TimelineWorkGroupRows";

type LivePhase = {
  readonly key: string;
  readonly label: ReactNode;
  readonly startIso: string | null;
  readonly groupId: string | undefined;
  readonly expanded: boolean;
};

/** What the turn's line says for the live row folded into it, or null when nothing is live. */
function useLivePhase(thought: LiveThoughtRow | undefined, turnStartIso: string | null) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const { liveAnswerPreview, providerStartingLabel } = use(TimelineRowActivityCtx);
  if (thought === undefined) return null;
  if (thought.kind === "work-live") {
    if (thought.entry.itemType === "reasoning") {
      return {
        key: "thinking",
        label: gt`Thinking…`,
        startIso: reasoningTiming(thought.entry).startIso,
        groupId: thought.groupId,
        expanded: thought.expanded,
      } satisfies LivePhase;
    }
    const label = liveToolLabel(thought, ctx.workspaceRoot, m);
    return {
      key: `tools:${countlessKey(label)}`,
      label,
      startIso: turnStartIso,
      groupId: thought.groupId,
      expanded: thought.expanded,
    } satisfies LivePhase;
  }
  // An approval waiting means nothing is thinking.
  if (ctx.pendingApprovals.size > 0) return null;
  const label =
    (providerStartingLabel === null ? null : m(providerStartingLabel)) ??
    thought.label ??
    liveAnswerPreview ??
    gt`Thinking…`;
  return {
    key: `thinking:${label}`,
    label,
    startIso: thought.createdAt ?? turnStartIso,
    groupId: undefined,
    expanded: false,
  } satisfies LivePhase;
}

/**
 * The running turn's one line: "Thinking… 3s", the calls it runs ("Reading 3 files…") or
 * "Working for 12s", crossfading in place. ../LiveLine.ts folds the live row under it into it.
 */
export function WorkingTimelineRow({ row }: { row: PeepsWorkingRow }) {
  const ctx = use(TimelineRowCtx);
  const { isCompacting, isPreparingWorktree, backgroundWorktreeSetup, providerStarting } =
    use(TimelineRowActivityCtx);
  const compacting = row.compacting === true || isCompacting;
  const live = useLivePhase(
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
  const startIso = live ? live.startIso : isPreparingWorktree ? null : row.createdAt;
  const liveGroupId = live?.groupId;
  return (
    <div className="border-b border-border/60 pb-2 pt-1">
      <ThoughtLineHead
        working
        label={null}
        doneLabel={null}
        phase={{
          key: live?.key ?? (compacting ? "compacting" : "working"),
          label: live?.label ?? workingLabel,
          timer: startIso ? <ThoughtLineTimer startIso={startIso} /> : null,
        }}
        glyph={
          compacting ? (
            <Minimize2Icon />
          ) : live?.key.startsWith("thinking") && providerStarting !== null ? (
            <ProviderStartingIcon
              environmentId={ctx.activeThreadEnvironmentId ?? null}
              instanceId={providerStarting.instanceId}
              driver={providerStarting.driver}
            />
          ) : undefined
        }
        {...(liveGroupId === undefined
          ? {}
          : {
              open: live?.expanded === true,
              onOpenChange: () => ctx.onToggleWorkGroup(liveGroupId, row.id),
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
  // An approval or a question still draws upstream's card.
  const item = row.entry.projectedItem?.item;
  if (item?.type === "approval_request" || row.entry.itemType === "user_input_request") {
    return <Upstream.LiveWorkEntryTimelineRow row={row} />;
  }
  return <LiveToolsRow row={row} />;
}

/** A run of calls below the turn's line (after text the model wrote): its own live line. */
function LiveToolsRow({ row }: { row: Extract<TimelineRow, { kind: "work-live" }> }) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const label = liveToolLabel(row, ctx.workspaceRoot, m);
  return (
    <ThoughtLineHead
      working={row.active}
      label={null}
      doneLabel={label}
      phase={{ key: countlessKey(label), label }}
      accessibleLabel={label}
      tone={workEntryDisplayIndicatesToolFailure(row.entry) ? "destructive" : "default"}
      open={row.expanded}
      onOpenChange={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    />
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
