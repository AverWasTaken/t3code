// The words of a running turn's tool calls as one line that updates in place: the latest call
// while it is alone ("Reading package.json"), a count while the same kind repeats ("Reading 3
// files…"), and upstream's past-tense summary once those are done ("Ran 2 commands").
import { summarizeToolGroup, toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
import { msg, part, plural } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { liveWorkEntryLabel } from "../chat/MessagesTimeline.logic";
import type { TimelineRow } from "../chat/timelineRowContext";

type LiveRow = Extract<TimelineRow, { kind: "work-live" }>;

function runningCountLabel(action: string, count: number, resolve: MessageResolver) {
  switch (action) {
    case "read":
      return resolve(msg`${plural({ count }, { other: part`Reading ${{ count }} files…` })}`);
    case "edit":
      return resolve(msg`${plural({ count }, { other: part`Editing ${{ count }} files…` })}`);
    case "command":
      return resolve(msg`${plural({ count }, { other: part`Running ${{ count }} commands…` })}`);
    case "file-search":
    case "code-search":
    case "search":
      return resolve(msg`${plural({ count }, { other: part`Searching, ${{ count }} so far…` })}`);
    default:
      return null;
  }
}

export function liveToolLabel(
  row: LiveRow,
  workspaceRoot: string | undefined,
  resolve: MessageResolver,
): string {
  const latest = row.entry;
  const calls = row.groupedEntries.filter(
    (entry) => entry.itemType !== "reasoning" && entry.itemType !== "approval_request",
  );
  const action = toolGroupAction(latest);
  let start = calls.length;
  while (start > 0 && toolGroupAction(calls[start - 1]!) === action) start -= 1;
  const run = calls.slice(start);
  const running = row.active && latest.toolLifecycleStatus === "inProgress";
  if (run.length <= 1) {
    // Upstream names a running edit by its path alone; the line says what it is doing.
    const path = latest.changedFiles?.[0];
    if (running && action === "edit" && path) {
      const file = path.split(/[\\/]/).pop() ?? path;
      return resolve(msg`Editing ${{ file }}`);
    }
    return liveWorkEntryLabel(latest, workspaceRoot, row.active, resolve);
  }
  return (
    (running ? runningCountLabel(action, run.length, resolve) : null) ??
    summarizeToolGroup(run, resolve).summary
  );
}

/** A label's crossfade key without its numbers, so a growing count ticks in place. */
export function countlessKey(label: string) {
  return label.replace(/\d+/g, "#");
}
