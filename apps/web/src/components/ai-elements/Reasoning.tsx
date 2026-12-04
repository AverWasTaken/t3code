// A model's reasoning the way React Bits' ThoughtLine reads it: "Thinking…" with a clock while it
// streams, "Thought for Ns" once it is done, and the text itself as muted markdown under the line when
// opened. Never a ticked step: tool calls are steps, thinking is prose.
import { useSyncLayout } from "@legendapp/list/react";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { useGT } from "gt-react";
import { use, useState } from "react";

import { m } from "~/i18n/messages";
import { tickTextContent } from "~/lib/tickTextContent";
import ChatMarkdown from "../ChatMarkdown";
import { MESSAGE_HEADING_LEVEL } from "../chat/TimelineRowParts";
import { formatWorkingTimerNow } from "../chat/TimelineWorkGroupRows.logic";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  WorkGroupViewCtx,
  type TimelineWorkEntry,
} from "../chat/timelineRowContext";
import { ThoughtLineHead } from "./ThoughtLine";
import { WorkLogDetails } from "./t3/WorkLog";

/** T3's live clock from a start time, on the server's clock. */
export function ThoughtLineTimer({ startIso }: { startIso: string }) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  return (
    <span
      ref={tickTextContent(() => formatWorkingTimerNow(startIso, activeThreadEnvironmentId), true)}
    />
  );
}

function useIsStreaming() {
  const { isWorking, latestRunId } = use(TimelineRowActivityCtx);
  return (entry: TimelineWorkEntry) =>
    isWorking && entry.runId === latestRunId && entry.toolLifecycleStatus === "inProgress";
}

export function reasoningTiming(entry: TimelineWorkEntry) {
  const item = entry.projectedItem?.item;
  const startedAt = item?.startedAt ?? null;
  const completedAt = item?.completedAt ?? null;
  return {
    startIso: startedAt ? DateTime.formatIso(startedAt) : entry.createdAt,
    durationMs:
      startedAt && completedAt
        ? DateTime.toEpochMillis(completedAt) - DateTime.toEpochMillis(startedAt)
        : null,
  };
}

/** The ThoughtLine for one reasoning entry. */
export function ReasoningHead({
  entry,
  working,
  open,
  onOpenChange,
}: {
  entry: TimelineWorkEntry;
  working: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const { startIso, durationMs } = reasoningTiming(entry);
  const label = gt`Thinking…`;
  const doneLabel =
    durationMs === null || durationMs < 0
      ? gt({ context: "noun, a reasoning step" })`Thought`
      : gt`Thought for ${{ duration: formatDuration(Math.max(durationMs, 1_000), m) }}`;
  return (
    <ThoughtLineHead
      working={working}
      label={label}
      doneLabel={doneLabel}
      accessibleLabel={working ? label : doneLabel}
      timer={<ThoughtLineTimer startIso={startIso} />}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}

/** Reasoning text as flowing, muted markdown that follows the stream while it runs. */
export function ReasoningText({ entries }: { entries: ReadonlyArray<TimelineWorkEntry> }) {
  const ctx = use(TimelineRowCtx);
  const isStreaming = useIsStreaming();
  return (
    <WorkLogDetails followLive={entries.some(isStreaming)}>
      {entries.map((entry) => (
        <ChatMarkdown
          key={entry.id}
          className="text-muted-foreground"
          text={entry.detail ?? ""}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          skills={ctx.skills}
          isStreaming={isStreaming(entry)}
          streamingId={entry.id}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onImageExpand={ctx.onImageExpand}
          lineBreaks
        />
      ))}
    </WorkLogDetails>
  );
}

/**
 * One reasoning entry: its line, and its text under it when opened. It opens by itself while it
 * streams and folds back into "Thought for Ns" when done, unless the reader opened or closed it.
 */
export function ReasoningBlock({
  entry,
  onToggle,
}: {
  entry: TimelineWorkEntry;
  /** Outside a work group's list: tells the timeline a row changed height. */
  onToggle?: (() => void) | undefined;
}) {
  const groupView = use(WorkGroupViewCtx);
  const streaming = useIsStreaming()(entry);
  const [choice, setChoice] = useState<boolean | null>(() =>
    groupView?.state.expandedEntries.has(entry.id) ? true : null,
  );
  const syncLayout = useSyncLayout();
  const open = choice ?? streaming;
  const onOpenChange = (next: boolean) => {
    if (groupView) {
      groupView.onToggleEntry();
      if (next) groupView.state.expandedEntries.add(entry.id);
      else groupView.state.expandedEntries.delete(entry.id);
    } else {
      onToggle?.();
    }
    setChoice(next);
    syncLayout();
  };
  return (
    <div data-slot="reasoning" className="min-w-0 py-0.5">
      <ReasoningHead entry={entry} working={streaming} open={open} onOpenChange={onOpenChange} />
      {open ? <ReasoningText entries={[entry]} /> : null}
    </div>
  );
}

/** Whether this reasoning entry is still streaming in. */
export function useReasoningStreaming(entry: TimelineWorkEntry) {
  return useIsStreaming()(entry);
}
