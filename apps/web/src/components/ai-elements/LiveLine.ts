// One live line per running turn: MessagesTimeline's rows pass through peepsLiveLine (a one-line
// hook), which folds upstream's "Thinking" row or the streaming thought right under "Working for"
// into that row, so one ThoughtLine crossfades between the two instead of stacking them.
// Tests keep upstream's rows, like the swaps in swap.vite.ts.
import type { MessagesTimelineRow } from "../chat/MessagesTimeline.logic";

type WorkingRow = Extract<MessagesTimelineRow, { kind: "working" }>;
export type LiveThoughtRow =
  | Extract<MessagesTimelineRow, { kind: "thinking" }>
  | Extract<MessagesTimelineRow, { kind: "work-live" }>;
export type PeepsWorkingRow = WorkingRow & { readonly peepsThought?: LiveThoughtRow };

function foldsIntoWorkingLine(row: MessagesTimelineRow | undefined): row is LiveThoughtRow {
  if (row?.kind === "thinking") return row.groupId === undefined;
  return row?.kind === "work-live" && row.active && row.entry.itemType === "reasoning";
}

function foldLiveThought(rows: MessagesTimelineRow[]): MessagesTimelineRow[] {
  const index = rows.findIndex((row) => row.kind === "working");
  const working = rows[index];
  const thought = rows[index + 1];
  if (working?.kind !== "working" || !foldsIntoWorkingLine(thought)) return rows;
  const row: PeepsWorkingRow = { ...working, peepsThought: thought };
  return rows.toSpliced(index, 2, row);
}

const passThrough = (rows: MessagesTimelineRow[]) => rows;

export const peepsLiveLine = import.meta.env.MODE === "test" ? passThrough : foldLiveThought;
