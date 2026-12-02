import type { RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { messageKind } from "./history.ts";
import type { Message, PeepsUpstream, Run, Thread } from "./upstream.ts";

const millis = DateTime.toEpochMillis;
const MAX_LINKS = 20;
const MAX_SENDERS = 20;

/** Where a turn the owner did not type came from. */
export type StartSource = "schedule" | "chat" | "itself" | "background" | "helper" | "other";

/** One step's reading: a thread's runs and a run's messages are read once. Never kept for the next. */
export function makeCause(upstream: PeepsUpstream["Service"]) {
  const runs = new Map<string, readonly Run[]>();
  const messages = new Map<string, readonly Message[]>();
  const threads = new Map<string, Thread | null>();
  const answers = new Map<string, boolean>();

  /** The owner's own words: typed, or the answer to a question no agent answered. */
  const isOwners = Effect.fn("Peeps.isOwners")(function* (message: Message, run: Run) {
    const kind = messageKind(message, run);
    if (kind.kind === "owner") return true;
    if (kind.kind !== "answer") return false;
    const question = yield* upstream.question(message.threadId, kind.questionId);
    if (question === undefined) return false;
    const since = millis(question.createdAt);
    const byAgents = yield* upstream.agentCommands(message.threadId, ["runtime-request.respond"]);
    return !byAgents.some((answer) => !(answer.at < since));
  });

  const runsOf = Effect.fn("Peeps.runsOf")(function* (threadId: ThreadId) {
    const before = runs.get(threadId);
    if (before !== undefined) return before;
    const found = yield* upstream.allRuns(threadId);
    runs.set(threadId, found);
    return found;
  });
  const runOf = (threadId: ThreadId, runId: RunId) =>
    Effect.map(runsOf(threadId), (found) => found.find((run) => run.id === runId));
  const messagesOf = Effect.fn("Peeps.messagesOf")(function* (threadId: ThreadId, runId: RunId) {
    const before = messages.get(runId);
    if (before !== undefined) return before;
    const found = yield* upstream.runMessages(threadId, runId);
    messages.set(runId, found);
    return found;
  });
  const threadOf = Effect.fn("Peeps.threadOf")(function* (threadId: ThreadId) {
    const before = threads.get(threadId);
    if (before !== undefined) return before;
    const found: Thread | null = yield* upstream.thread(threadId);
    threads.set(threadId, found);
    return found;
  });

  /** The turn that was going on, or the last one before. */
  const runAt = Effect.fn("Peeps.runAt")(function* (threadId: ThreadId, at: number, not?: RunId) {
    const started = (yield* runsOf(threadId)).filter(
      (run) => run.id !== not && run.startedAt !== null && millis(run.startedAt) <= at,
    );
    return started.reduce<Run | undefined>(
      (latest, run) =>
        latest === undefined || millis(run.startedAt!) >= millis(latest.startedAt!) ? run : latest,
      undefined,
    );
  });

  /**
   * The owner's words lead to this turn: typed in it, or in the turn whose background work or T3
   * helper it goes on from. What another chat or a schedule starts has nobody's words behind it.
   */
  const ownerBehind = Effect.fn("Peeps.ownerBehind")(function* (thread: Thread, run: Run) {
    const before = answers.get(run.id);
    if (before !== undefined) return before;
    // Each turn once: a chat and its helper may write to each other, and one turn may go on from many.
    const visited = new Set<string>([run.id]);
    let layer: readonly { readonly thread: Thread; readonly run: Run }[] = [{ thread, run }];
    let found = false;
    for (let links = 0; links <= MAX_LINKS && layer.length > 0 && !found; links += 1) {
      const next: { readonly thread: Thread; readonly run: Run }[] = [];
      for (const step of layer) {
        const own = yield* messagesOf(step.thread.id, step.run.id);
        for (const message of own) found ||= yield* isOwners(message, step.run);
        if (found) break;
        for (const message of own) {
          const earlier = yield* beforeMessage(step.thread, message, step.run);
          if (earlier === null || visited.has(earlier.run.id)) continue;
          visited.add(earlier.run.id);
          // Only a no is worth keeping on the way: a yes does not say how many links it took.
          if (answers.get(earlier.run.id) !== false) next.push(earlier);
        }
      }
      layer = next;
    }
    answers.set(run.id, found);
    return found;
  });

  /** The turn a message goes on from, null when it is nobody's continuation. */
  const beforeMessage = Effect.fn("Peeps.beforeMessage")(function* (
    thread: Thread,
    message: Message,
    run: Run,
  ) {
    const kind = messageKind(message, run);
    const at = millis(message.createdAt);
    if (kind.kind === "result") {
      const parent = yield* runOf(thread.id, kind.parentRunId);
      return parent === undefined ? null : { thread, run: parent };
    }
    if (kind.kind === "own") {
      const named = run.restartContinuationOfRunId ?? run.usageLimitContinuationOfRunId;
      const parent =
        named === undefined ? yield* runAt(thread.id, at, run.id) : yield* runOf(thread.id, named);
      return parent === undefined ? null : { thread, run: parent };
    }
    if (kind.kind !== "sender" || kind.threadId === thread.id) return null;
    const sender = yield* threadOf(kind.threadId);
    if (sender === null || !isFamily(thread, sender)) return null;
    const parent = yield* runAt(sender.id, at);
    return parent === undefined ? null : { thread: sender, run: parent };
  });

  /** A chat and a helper T3 started for it. */
  const isFamily = (a: Thread, b: Thread) =>
    (a.lineage.relationshipToParent === "subagent" && a.lineage.parentThreadId === b.id) ||
    (b.lineage.relationshipToParent === "subagent" && b.lineage.parentThreadId === a.id);

  /** Why a message counts as a turn nobody typed, null when it does not count. */
  const countsAs = Effect.fn("Peeps.countsAs")(function* (
    thread: Thread,
    message: Message,
    run: Run,
  ) {
    if (yield* isOwners(message, run)) return null;
    const kind = messageKind(message, run);
    const before = yield* beforeMessage(thread, message, run);
    if (before !== null && (yield* ownerBehind(before.thread, before.run))) return null;
    const source: StartSource =
      kind.kind === "schedule"
        ? "schedule"
        : kind.kind === "own" || kind.kind === "result"
          ? "background"
          : kind.kind === "sender"
            ? kind.threadId === thread.id
              ? "itself"
              : before !== null
                ? "helper"
                : "chat"
            : "other";
    return source;
  });

  /**
   * The bot that sent it, null for anybody else. Back through chats: one that another bot started speaks
   * for that bot, in whichever project it is. Only a message says who sent it; what a schedule starts
   * does not.
   */
  const sentBy = Effect.fn("Peeps.sentBy")(function* (message: Message, bots: ReadonlySet<string>) {
    let sender = message.senderThreadId;
    let found: string | null = null;
    const seen = new Set<string>();
    for (let step = 0; step < MAX_SENDERS && sender !== undefined; step += 1) {
      if (seen.has(sender)) break;
      seen.add(sender);
      const thread: Thread | null = yield* threadOf(sender);
      if (thread === null) break;
      if (bots.has(thread.projectId)) found = thread.projectId;
      sender = (yield* firstMessage(thread))?.senderThreadId;
    }
    return found;
  });

  const firstMessage = Effect.fn("Peeps.firstMessage")(function* (thread: Thread) {
    const first = (yield* runsOf(thread.id)).reduce<Run | undefined>(
      (lowest, run) => (lowest === undefined || run.ordinal < lowest.ordinal ? run : lowest),
      undefined,
    );
    if (first === undefined) return undefined;
    const own = yield* messagesOf(thread.id, first.id);
    return own.toSorted((a, b) => millis(a.createdAt) - millis(b.createdAt))[0];
  });

  return { isOwners, messagesOf, runOf, threadOf, ownerBehind, countsAs, sentBy };
}
