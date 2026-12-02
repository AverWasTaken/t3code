import type { RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { messageKind } from "./history.ts";
import type { Message, PeepsUpstream, Run, Thread, UpstreamReadError } from "./upstream.ts";

const millis = DateTime.toEpochMillis;
const MAX_LINKS = 20;
const MAX_SENDERS = 5;

/** Where a turn the owner did not type came from. */
export type StartSource = "schedule" | "chat" | "itself" | "background" | "helper" | "other";

export function makeCause(upstream: PeepsUpstream["Service"]) {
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

  const messagesOf = upstream.runMessages;

  /** The turn that was going on, or the last one before. */
  const runAt = Effect.fn("Peeps.runAt")(function* (threadId: ThreadId, at: number, not?: RunId) {
    const started = (yield* upstream.allRuns(threadId)).filter(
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
  const ownerBehind: (
    thread: Thread,
    run: Run,
    links: number,
  ) => Effect.Effect<boolean, UpstreamReadError> = Effect.fn("Peeps.ownerBehind")(function* (
    thread: Thread,
    run: Run,
    links: number,
  ) {
    const messages = yield* messagesOf(thread.id, run.id);
    for (const message of messages) {
      if (yield* isOwners(message, run)) return true;
    }
    if (links >= MAX_LINKS) return false;
    for (const message of messages) {
      const before = yield* beforeMessage(thread, message, run);
      if (before !== null && (yield* ownerBehind(before.thread, before.run, links + 1))) {
        return true;
      }
    }
    return false;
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
      const parent = yield* upstream.run(thread.id, kind.parentRunId);
      return parent === undefined ? null : { thread, run: parent };
    }
    if (kind.kind === "own") {
      const named = run.restartContinuationOfRunId ?? run.usageLimitContinuationOfRunId;
      const parent =
        named === undefined
          ? yield* runAt(thread.id, at, run.id)
          : yield* upstream.run(thread.id, named);
      return parent === undefined ? null : { thread, run: parent };
    }
    if (kind.kind !== "sender" || kind.threadId === thread.id) return null;
    const sender = yield* upstream.thread(kind.threadId);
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
    if (before !== null && (yield* ownerBehind(before.thread, before.run, 1))) return null;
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
   * The bot that sent it, also through chats it started in between, null for anybody else. Only a
   * message says who sent it; what a schedule starts does not.
   */
  const sentBy = Effect.fn("Peeps.sentBy")(function* (message: Message, bots: ReadonlySet<string>) {
    let sender = message.senderThreadId;
    const seen = new Set<string>();
    for (let step = 0; step < MAX_SENDERS && sender !== undefined; step += 1) {
      if (seen.has(sender)) return null;
      seen.add(sender);
      const thread: Thread | null = yield* upstream.thread(sender);
      if (thread === null) return null;
      if (bots.has(thread.projectId)) return thread.projectId;
      const messages: readonly Message[] = yield* upstream.userMessages(thread.id);
      sender = messages.toSorted((a, b) => millis(a.createdAt) - millis(b.createdAt))[0]
        ?.senderThreadId;
    }
    return null;
  });

  return { isOwners, messagesOf, ownerBehind, countsAs, sentBy };
}
