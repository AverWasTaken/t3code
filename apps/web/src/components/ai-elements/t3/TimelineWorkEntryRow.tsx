// Reasoning entries as thinking, not as work-log steps: a ThoughtLine with its text under it (see
// ../Reasoning.tsx). Every other entry is upstream's row. The app loads this file in place of
// components/chat/TimelineWorkEntryRow.tsx (see ../swap.vite.ts).
import { memo, type ComponentProps } from "react";

import * as Upstream from "../../chat/TimelineWorkEntryRow";
import type { TimelineWorkEntry } from "../../chat/timelineRowContext";
import { ReasoningBlock, ReasoningText } from "../Reasoning";

export * from "../../chat/TimelineWorkEntryRow";

export const SimpleWorkEntryRow = memo(function SimpleWorkEntryRow(
  props: ComponentProps<typeof Upstream.SimpleWorkEntryRow>,
) {
  if (props.workEntry.itemType === "reasoning") {
    return <ReasoningBlock entry={props.workEntry} onToggle={props.onToggleEntry} />;
  }
  return <Upstream.SimpleWorkEntryRow {...props} />;
});

/** A group of only reasoning, opened: its line is the group's, so just the text, block by block. */
export function ReasoningTraceContent({ entries }: { entries: ReadonlyArray<TimelineWorkEntry> }) {
  return <ReasoningText entries={entries} />;
}
