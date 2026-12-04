// A finished turn's "Worked for Ns" fold as a settled React Bits ThoughtLine. MessagesTimeline's
// TurnFoldTimelineRow returns this through its one-line hook; tests keep upstream's fold, like the
// swaps in swap.vite.ts.
import { use, type ReactNode } from "react";

import { TimelineRowTimestamp } from "../chat/TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "../chat/timelineRowContext";
import { ThoughtLineHead } from "./ThoughtLine";

function TurnFoldLine({
  row,
  loading,
  error,
  toggle,
  skeleton,
}: {
  row: Extract<TimelineRow, { kind: "turn-fold" }>;
  loading: boolean;
  error: string | null;
  toggle: () => void;
  skeleton: ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const label = error ? `${row.label} · ${error}` : row.label;
  return (
    <div className="group/timeline-row border-b border-border/60 pb-2 pe-0.5 pt-1">
      <ThoughtLineHead
        working={false}
        label={label}
        doneLabel={label}
        accessibleLabel={label}
        open={row.expanded}
        onOpenChange={toggle}
        toggleProps={{ "aria-busy": loading, "data-scroll-anchor-ignore": true }}
        trailing={
          <TimelineRowTimestamp
            createdAt={row.createdAt}
            timestampFormat={ctx.timestampFormat}
            className="ms-auto"
          />
        }
      />
      {loading ? skeleton : null}
    </div>
  );
}

export const PeepsTurnFold = import.meta.env.MODE === "test" ? null : TurnFoldLine;
