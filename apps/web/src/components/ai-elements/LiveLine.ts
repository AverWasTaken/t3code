// One live line per running turn: the live row right under "Working for" (upstream's "Thinking"
// row, the streaming thought, or the running calls) is folded into that row, so one ThoughtLine
// crossfades between them instead of stacking two lines. Used by ./RowMotion.tsx.
import type { MessagesTimelineRow } from "../chat/MessagesTimeline.logic";

type WorkingRow = Extract<MessagesTimelineRow, { kind: "working" }>;
export type LiveThoughtRow =
  | Extract<MessagesTimelineRow, { kind: "thinking" }>
  | Extract<MessagesTimelineRow, { kind: "work-live" }>;
export type PeepsWorkingRow = WorkingRow & { readonly peepsThought?: LiveThoughtRow };

function foldsIntoWorkingLine(row: MessagesTimelineRow | undefined): row is LiveThoughtRow {
  if (row?.kind === "thinking") return row.groupId === undefined;
  if (row?.kind !== "work-live" || !row.active) return false;
  // An approval or a failed call keeps its own row: those ask for the user.
  const { itemType, toolLifecycleStatus } = row.entry;
  return (
    itemType !== "approval_request" &&
    itemType !== "user_input_request" &&
    toolLifecycleStatus !== "failed"
  );
}

export function foldLiveThought(rows: MessagesTimelineRow[]): MessagesTimelineRow[] {
  const index = rows.findIndex((row) => row.kind === "working");
  const working = rows[index];
  const thought = rows[index + 1];
  if (working?.kind !== "working" || !foldsIntoWorkingLine(thought)) return rows;
  const row: PeepsWorkingRow = { ...working, peepsThought: thought };
  return rows.toSpliced(index, 2, row);
}
