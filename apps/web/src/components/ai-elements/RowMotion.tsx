// MessagesTimeline's rows pass through usePeepsRows and PeepsRowMotion (one-line hooks): new rows
// grow in, and the rows upstream drops into the "Worked for" fold when a turn ends stay a moment to
// fold shut where they stood instead of vanishing. Tests keep upstream's rows and rows.
import "./row-motion.css";

import { useEffect, useState, type ComponentType } from "react";

import type { MessagesTimelineRow } from "../chat/MessagesTimeline.logic";
import { foldLiveThought } from "./LiveLine";

type Motion = "enter" | "fade" | "leave";
type MotionRow = MessagesTimelineRow & { readonly peepsMotion?: Motion };

type Ghost = { readonly row: MessagesTimelineRow; readonly afterId: string | null };
type MotionState = {
  readonly identity: string;
  readonly source: MessagesTimelineRow[];
  readonly rows: MessagesTimelineRow[];
  readonly version: number;
  readonly entering: ReadonlyMap<string, Motion>;
  readonly ghosts: ReadonlyArray<Ghost>;
};

const SETTLE_MS = 450;

function start(identity: string, source: MessagesTimelineRow[]): MotionState {
  return {
    identity,
    source,
    rows: foldLiveThought(source),
    version: 0,
    entering: new Map(),
    ghosts: [],
  };
}

function advance(state: MotionState, source: MessagesTimelineRow[]): MotionState {
  const rows = foldLiveThought(source);
  const before = new Set(state.rows.map((row) => row.id));
  const after = new Set(rows.map((row) => row.id));
  const entering = new Map([...state.entering].filter(([id]) => after.has(id)));
  const ghosts = state.ghosts.filter((ghost) => !after.has(ghost.row.id));
  let added = false;
  // Older history loading above the first row the user already had is not news.
  const firstKnown = rows.findIndex((row) => before.has(row.id));
  // A new row that takes the place of one that just left (the fold for the working line, a group
  // summary for its live line) settles in place instead of growing.
  const nextBefore = new Map(state.rows.map((row, index) => [row.id, state.rows[index + 1]?.id]));
  for (const [index, row] of rows.entries()) {
    if (before.has(row.id) || firstKnown < 0 || index < firstKnown) continue;
    const replaced = nextBefore.get(rows[index - 1]?.id ?? "");
    const takesPlace = replaced !== undefined && !after.has(replaced);
    entering.set(row.id, row.kind === "turn-fold" || takesPlace ? "fade" : "enter");
    added = true;
  }
  const fold = rows.find((row) => row.kind === "turn-fold" && !before.has(row.id));
  if (fold) {
    let afterId: string | null = null;
    for (const row of state.rows) {
      if (after.has(row.id)) afterId = row.id;
      else if (row.kind === "working") afterId = fold.id;
      else {
        ghosts.push({ row, afterId });
        added = true;
      }
    }
  }
  return {
    identity: state.identity,
    source,
    rows,
    version: added ? state.version + 1 : state.version,
    entering,
    ghosts,
  };
}

function withMotion(state: MotionState): MessagesTimelineRow[] {
  if (state.entering.size === 0 && state.ghosts.length === 0) return state.rows;
  const ghostsAfter = new Map<string | null, MotionRow[]>();
  for (const { row, afterId } of state.ghosts) {
    const key = afterId !== null && state.rows.some((each) => each.id === afterId) ? afterId : null;
    ghostsAfter.set(key, [...(ghostsAfter.get(key) ?? []), { ...row, peepsMotion: "leave" }]);
  }
  const result: MessagesTimelineRow[] = [...(ghostsAfter.get(null) ?? [])];
  for (const row of state.rows) {
    const motion = state.entering.get(row.id);
    result.push(motion ? ({ ...row, peepsMotion: motion } as MotionRow) : row);
    result.push(...(ghostsAfter.get(row.id) ?? []));
  }
  return result;
}

function usePeepsRowsWithMotion(
  source: MessagesTimelineRow[],
  identity: string,
): MessagesTimelineRow[] {
  const [state, setState] = useState(() => start(identity, source));
  let current = state;
  if (state.identity !== identity) current = start(identity, source);
  else if (state.source !== source) current = advance(state, source);
  if (current !== state) setState(current);
  const moving = current.entering.size > 0 || current.ghosts.length > 0;
  const { version } = current;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the motion flags once their animations have run (a timer)
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(
      () =>
        setState((latest) =>
          latest.version === version ? { ...latest, entering: new Map(), ghosts: [] } : latest,
        ),
      SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [moving, version]);
  return withMotion(current);
}

const upstreamRows = (source: MessagesTimelineRow[], _identity: string) => source;

export const usePeepsRows = import.meta.env.MODE === "test" ? upstreamRows : usePeepsRowsWithMotion;

type RowContent = ComponentType<{ row: MessagesTimelineRow }>;

function RowMotion({ row, content: Content }: { row: MessagesTimelineRow; content: RowContent }) {
  return (
    <div data-peeps-row="" data-motion={(row as MotionRow).peepsMotion}>
      <div>
        <Content row={row} />
      </div>
    </div>
  );
}

function RowMotionInTests({
  row,
  content: Content,
}: {
  row: MessagesTimelineRow;
  content: RowContent;
}) {
  return <Content row={row} />;
}

export const PeepsRowMotion = import.meta.env.MODE === "test" ? RowMotionInTests : RowMotion;
