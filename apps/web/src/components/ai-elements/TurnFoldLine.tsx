// A finished turn's "Worked for Ns" fold as a settled React Bits ThoughtLine. MessagesTimeline's
// TurnFoldTimelineRow returns this through its one-line hook; tests keep upstream's fold, like the
// swaps in swap.vite.ts.
import { useGT } from "gt-react";
import { use } from "react";

import { TimelineRowTimestamp } from "../chat/TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "../chat/timelineRowContext";
import { Skeleton } from "../ui/skeleton";
import { ThoughtLineHead } from "./ThoughtLine";

function TurnFoldLine({
  row,
  fold,
}: {
  row: Extract<TimelineRow, { kind: "turn-fold" }>;
  /** Upstream's useDeferredWorkLoading for this fold. */
  fold: { loading: boolean; error: string | null; toggle: () => void };
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const label = fold.error ? `${row.label} · ${fold.error}` : row.label;
  return (
    <div className="group/timeline-row border-b border-border/60 pb-2 pe-0.5 pt-1">
      <ThoughtLineHead
        working={false}
        label={label}
        doneLabel={label}
        accessibleLabel={label}
        open={row.expanded}
        onOpenChange={fold.toggle}
        toggleProps={{ "aria-busy": fold.loading, "data-scroll-anchor-ignore": true }}
        trailing={
          <TimelineRowTimestamp
            createdAt={row.createdAt}
            timestampFormat={ctx.timestampFormat}
            className="ms-auto"
          />
        }
      />
      {fold.loading ? (
        <div
          role="status"
          aria-label={gt`Loading work history`}
          className="space-y-2 px-1 pb-1 pt-3"
        >
          <div className="flex items-center gap-2" aria-hidden="true">
            <Skeleton className="size-3 shrink-0" />
            <Skeleton shape="pill" className="h-2.5 w-2/5" />
          </div>
          <div className="flex items-center gap-2" aria-hidden="true">
            <Skeleton className="size-3 shrink-0" />
            <Skeleton shape="pill" className="h-2.5 w-3/5" />
          </div>
          <div className="flex items-center gap-2" aria-hidden="true">
            <Skeleton className="size-3 shrink-0" />
            <Skeleton shape="pill" className="h-2.5 w-1/3" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export const PeepsTurnFold = import.meta.env.MODE === "test" ? null : TurnFoldLine;
