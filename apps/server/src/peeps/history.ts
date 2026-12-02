import type { RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { PeepsDatabaseError } from "./database.ts";
import type { Refusal } from "./identity.ts";
import {
  canonical,
  ranAsTrusted,
  runsInChat,
  sha,
  type TrustedSchedule,
} from "./trustedSchedule.ts";
import type { Message, PeepsUpstream, Run, Thread, UpstreamReadError } from "./upstream.ts";

/** Something in a chat that the owner did not write, trust or start. */
export interface Foreign {
  readonly key: string;
  readonly why: Refusal;
  readonly runId: RunId | null;
  readonly at: number;
  readonly from:
    | { readonly kind: "chat"; readonly threadId: ThreadId }
    | { readonly kind: "schedule"; readonly taskId: ScheduledTaskId }
    | { readonly kind: "machine" | "pull-request" | "unknown" };
  /** Null when the owner can't be shown all of it. Then only a new chat helps. */
  readonly text: string | null;
  /** Changes with the content, so what the owner agreed to can't be swapped. */
  readonly sha: string;
}

type Reads = PeepsDatabaseError | UpstreamReadError;

export interface HistoryRules {
  readonly trusted: (taskId: string) => Effect.Effect<TrustedSchedule | undefined, Reads>;
  /** Rule 1 for another chat of the bot, also when it is archived. */
  readonly isBotsChat: (thread: Thread) => Effect.Effect<boolean, Reads>;
  readonly startedBySchedule: (threadId: ThreadId) => Effect.Effect<boolean, Reads>;
}

type MessageKind =
  | { readonly kind: "owner" | "own" }
  | { readonly kind: "sender"; readonly threadId: ThreadId }
  | { readonly kind: "answer"; readonly questionId: string }
  | { readonly kind: "schedule"; readonly taskId: ScheduledTaskId }
  | { readonly kind: "result"; readonly parentRunId: RunId }
  | { readonly kind: "refused"; readonly why: Refusal };

const ANSWER = "async-answer:";
const FEEDBACK = "approval-feedback:";
const LIMIT_RESUME = "limit-resume:";

const OWN_WORK: ReadonlySet<string> = new Set([
  "subagent",
  "command",
  "background_task",
  "delegated_task",
  "system",
]);

/** Who a message speaks for, from T3's own fields. Anything that is not clearly allowed is refused. */
export function messageKind(message: Message, run: Run): MessageKind {
  const refused = (why: Refusal): MessageKind => ({ kind: "refused", why });
  if (message.linkedSender !== undefined || message.workflowScript !== undefined) {
    return refused("another-agent-wrote");
  }
  if (message.context?.guest !== undefined) return refused("shared-with-guests");
  const source = message.notification?.source;
  // Any agent can put a pull request watch on any thread, and it quotes what strangers wrote. A
  // provider's own monitor has the same kind.
  if (
    source?.kind === "monitor" &&
    (message.creationSource !== "provider" ||
      source.pullRequest !== undefined ||
      source.otherPullRequests !== undefined)
  ) {
    return refused("pull-request-watch");
  }
  if (message.scheduledTaskId !== undefined) {
    return message.senderThreadId === undefined &&
      source === undefined &&
      message.delegatedCompletion === undefined
      ? { kind: "schedule", taskId: message.scheduledTaskId }
      : refused("another-agent-wrote");
  }
  if (message.createdBy === "user") {
    if (message.senderThreadId !== undefined) return refused("another-agent-wrote");
    const byHand = message.creationSource === "web" || message.creationSource === "mobile";
    // The owner's Resume: T3 writes its own notice into the owner's empty message.
    if (byHand && run.manualContinuationOfRunId !== undefined && source?.kind === "system") {
      return { kind: "owner" };
    }
    if (
      source !== undefined ||
      message.delegatedCompletion !== undefined ||
      message.idleCompaction !== undefined
    ) {
      return refused("another-agent-wrote");
    }
    if (byHand) return { kind: "owner" };
    if (message.creationSource !== "server") return refused("another-agent-wrote");
    if (message.id.startsWith(FEEDBACK)) return { kind: "owner" };
    return message.id.startsWith(ANSWER)
      ? { kind: "answer", questionId: message.id.slice(ANSWER.length) }
      : refused("another-agent-wrote");
  }
  if (message.createdBy !== "agent") return refused("another-agent-wrote");
  if (message.senderThreadId !== undefined) {
    return { kind: "sender", threadId: message.senderThreadId };
  }
  if (message.creationSource !== "server" && message.creationSource !== "provider") {
    return refused("another-agent-wrote");
  }
  if (message.delegatedCompletion !== undefined) {
    return { kind: "result", parentRunId: message.delegatedCompletion.parentRunId };
  }
  if (
    message.idleCompaction !== undefined ||
    (source !== undefined && (OWN_WORK.has(source.kind) || source.kind === "monitor"))
  ) {
    return { kind: "own" };
  }
  // T3's "continue where you left off" after a usage limit carries no notice.
  return source === undefined &&
    run.usageLimitContinuationOfRunId !== undefined &&
    message.id.startsWith(LIMIT_RESUME)
    ? { kind: "own" }
    : refused("another-agent-wrote");
}

const MAX_RUNS = 10_000;
const MAX_CHATS = 200;
const MAX_TEXT = 64 * 1024;
const millis = DateTime.toEpochMillis;

/** Commands that change the owner's words or speak for the owner, and leave no name on a message. */
const SILENT_WRITES = {
  "queued-run.edit": "queue-edited-by-agent",
  "runtime-request.respond": "answered-by-agent",
} as const satisfies Record<string, Refusal>;

const WORKING: ReadonlySet<string> = new Set(["preparing", "starting", "running", "waiting"]);

/** Did any of its work reach the provider? A queued or cancelled run did not. */
const hasRun = (run: Run) => run.startedAt !== null || WORKING.has(run.status);

/** The words and what came with them, so that a later change shows. Not the run: T3 may move it. */
const messageSha = (message: Message) =>
  sha(
    canonical([
      message.text,
      message.createdBy,
      message.creationSource,
      message.senderThreadId ?? null,
      message.linkedSender ?? null,
      message.scheduledTaskId ?? null,
      message.notification ?? null,
      message.attachments,
      message.context ?? null,
    ]),
  );

/** Reasons a message can be agreed to afterwards: it is plain words, shown in full. */
const CAN_BE_SHOWN: ReadonlySet<Refusal> = new Set([
  "another-agent-wrote",
  "schedule-not-trusted",
  "pull-request-watch",
]);

const foreignMessage = (message: Message, why: Refusal): Foreign => ({
  key: `message:${message.id}`,
  why,
  runId: message.runId,
  at: millis(message.createdAt),
  from:
    message.senderThreadId !== undefined
      ? { kind: "chat", threadId: message.senderThreadId }
      : message.scheduledTaskId !== undefined
        ? { kind: "schedule", taskId: message.scheduledTaskId }
        : {
            kind:
              message.linkedSender !== undefined
                ? "machine"
                : why === "pull-request-watch"
                  ? "pull-request"
                  : "unknown",
          },
  text:
    CAN_BE_SHOWN.has(why) &&
    message.attachments.length === 0 &&
    message.context === undefined &&
    message.workflowScript === undefined &&
    message.text.trim().length > 0 &&
    message.text.length <= MAX_TEXT
      ? message.text
      : null,
  sha: messageSha(message),
});

/** Something no click can cover. */
const hidden = (key: string, why: Refusal, at = 0, runId: RunId | null = null): Foreign => ({
  key,
  why,
  runId,
  at,
  from: { kind: "unknown" },
  text: null,
  sha: "",
});

/** Another chat whose words or results came into this one. `issue` is what that is if it isn't clean. */
interface Link {
  readonly threadId: ThreadId;
  /** A helper's chat: what its parent writes is its own. */
  readonly parent: ThreadId | null;
  /** A fork only has what ran before it was made. */
  readonly until: number;
  readonly issue: Foreign;
}

interface Found {
  readonly issues: readonly Foreign[];
  readonly links: readonly Link[];
}

export function makeHistory(upstream: PeepsUpstream["Service"], rules: HistoryRules) {
  /** One look at a chat and the chats behind it, so each is read once. */
  const start = () => {
    const trusted = new Map<string, TrustedSchedule | undefined>();
    const read = new Map<string, Found>();

    const trustedSchedule = Effect.fn("Peeps.trustedSchedule")(function* (taskId: string) {
      if (!trusted.has(taskId)) trusted.set(taskId, yield* rules.trusted(taskId));
      return trusted.get(taskId);
    });

    const judgeMessage = Effect.fn("Peeps.judgeMessage")(function* (
      thread: Thread,
      message: Message,
      run: Run,
      runs: ReadonlySet<RunId>,
      /** Its parent, when it is a helper's chat, and its own helpers: judged as a whole, by their link. */
      family: ReadonlySet<ThreadId | null>,
    ) {
      const kind = messageKind(message, run);
      switch (kind.kind) {
        case "owner":
        case "own":
          return null;
        case "refused":
          return kind.why;
        case "sender":
          return kind.threadId === thread.id || family.has(kind.threadId) ? null : "sender";
        case "result":
          return runs.has(kind.parentRunId) ? null : "continues-other-work";
        case "answer":
          // Whether another agent gave it shows in the thread's receipts.
          return (yield* upstream.question(thread.id, kind.questionId)) === undefined
            ? "answered-by-agent"
            : null;
        case "schedule": {
          const schedule = yield* trustedSchedule(kind.taskId);
          if (schedule === undefined) return "schedule-not-trusted";
          const inChat = runsInChat(schedule.terms);
          const ran = ranAsTrusted(schedule, {
            thread,
            message,
            run,
            modes: inChat ? undefined : yield* upstream.startedModes(thread.id, run.id),
            startedThread: !inChat && (yield* rules.startedBySchedule(thread.id)),
          });
          return ran ? null : "schedule-not-trusted";
        }
      }
    });

    const readChat = Effect.fn("Peeps.readChat")(function* (
      thread: Thread,
      parent: ThreadId | null,
      until: number,
    ) {
      const issues: Foreign[] = [];
      const links: Link[] = [];
      const runs = yield* upstream.allRuns(thread.id);
      if (runs.length > MAX_RUNS) {
        return { issues: [hidden("too-long", "unreadable")], links } satisfies Found;
      }
      const helpers = yield* upstream.helpers(thread.id);
      const children = new Set(helpers.map((helper) => helper.childThreadId));
      const family = new Set<ThreadId | null>([parent, ...children]);
      const runIds = new Set(runs.map((run) => run.id));
      const byRun = Map.groupBy(
        yield* upstream.userMessages(thread.id),
        (message) => message.runId,
      );
      // Words without a run were there before T3: an import.
      if (byRun.has(null)) issues.push(hidden("imported", "not-started-by-you"));
      for (const run of runs) {
        if (!hasRun(run) || (run.startedAt !== null && millis(run.startedAt) > until)) continue;
        const messages = byRun.get(run.id) ?? [];
        if (messages.length === 0) {
          issues.push(hidden(`run:${run.id}`, "unreadable", millis(run.requestedAt), run.id));
        }
        for (const message of messages) {
          const why = yield* judgeMessage(thread, message, run, runIds, family);
          if (why === null) continue;
          if (why === "sender") {
            links.push({
              threadId: message.senderThreadId!,
              parent: null,
              until: Infinity,
              issue: foreignMessage(message, "another-agent-wrote"),
            });
          } else {
            issues.push(foreignMessage(message, why));
          }
        }
      }

      const silent = yield* upstream.agentCommands(thread.id, Object.keys(SILENT_WRITES));
      for (const [index, command] of silent.entries()) {
        // T3 does not keep what it changed. A date that can't be read counts as any time.
        if (command.at > until) continue;
        const why = SILENT_WRITES[command.type as keyof typeof SILENT_WRITES];
        issues.push(hidden(`${command.type}:${index}`, why, command.at));
      }

      for (const helper of helpers) {
        if (helper.remote) issues.push(hidden("remote-helper", "from-another-machine"));
        else if (helper.childThreadId !== null) {
          links.push({
            threadId: helper.childThreadId,
            parent: thread.id,
            until: Infinity,
            issue: hidden(`helper:${helper.childThreadId}`, "helper-not-clean"),
          });
        }
      }

      for (const transfer of yield* upstream.contextTransfers(thread.id)) {
        if (transfer.targetThreadId !== thread.id) continue;
        const source = transfer.sourceThreadId;
        if (source === thread.id || source === parent || children.has(source)) continue;
        const at = millis(transfer.createdAt);
        // A fork is judged below, by what the thread says it came from.
        if (at > until || transfer.type === "fork") continue;
        const issue = hidden(
          `transfer:${transfer.id}`,
          "merged-by-agent",
          at,
          transfer.targetRunId,
        );
        if (transfer.type === "merge_back" && transfer.createdBy === "user") {
          links.push({ threadId: source, parent: null, until: Infinity, issue });
        } else issues.push(issue);
      }

      if (thread.forkedFrom !== null || thread.lineage.relationshipToParent === "fork") {
        const source =
          thread.forkedFrom?.type === "run"
            ? thread.forkedFrom.threadId
            : thread.lineage.parentThreadId;
        const issue = hidden("fork", "fork-not-clean");
        if (source === null || source === thread.id) issues.push(issue);
        // T3 says the same of a helper's chat and its parent.
        else if (source !== parent) {
          const made = millis(thread.createdAt);
          links.push({ threadId: source, parent: null, until: made, issue });
        }
      }
      return { issues, links } satisfies Found;
    });

    const readOnce = Effect.fn("Peeps.readOnce")(function* (
      thread: Thread,
      parent: ThreadId | null,
      until: number,
    ) {
      const key = `${thread.id}|${parent}|${until}`;
      const before = read.get(key);
      if (before !== undefined) return before;
      const found = yield* readChat(thread, parent, until);
      read.set(key, found);
      return found;
    });

    /** Nothing foreign in the chat behind a link, nor in any chat behind that one. */
    const isClean = Effect.fn("Peeps.isClean")(function* (
      root: Thread,
      link: Link,
      rootIssues: readonly Foreign[],
    ) {
      const walked = new Set<string>();
      const open: Link[] = [link];
      for (let next = open.pop(); next !== undefined; next = open.pop()) {
        const key = `${next.threadId}|${next.parent}|${next.until}`;
        if (walked.has(key)) continue;
        if (walked.size >= MAX_CHATS) return false;
        walked.add(key);
        // It came round to the chat that is judged: its own foreign messages are listed there.
        if (next.threadId === root.id) {
          if (rootIssues.length > 0) return false;
          continue;
        }
        const thread = yield* upstream.thread(next.threadId);
        if (thread === null || thread.deletedAt !== null) return false;
        if (
          next.parent === null &&
          (thread.projectId !== root.projectId || !(yield* rules.isBotsChat(thread)))
        ) {
          return false;
        }
        const found = yield* readOnce(thread, next.parent, next.until);
        if (found.issues.length > 0) return false;
        open.push(...found.links);
      }
      return true;
    });

    return { readOnce, isClean };
  };

  return {
    /** What a schedule ran in a chat as it was trusted. */
    ranAs: Effect.fn("Peeps.ranAs")(function* (thread: Thread, trusted: TrustedSchedule) {
      const runs = new Map((yield* upstream.allRuns(thread.id)).map((run) => [run.id, run]));
      return (yield* upstream.userMessages(thread.id)).flatMap((message) => {
        const run = message.runId === null ? undefined : runs.get(message.runId);
        if (run === undefined || message.scheduledTaskId !== trusted.taskId) return [];
        const same = ranAsTrusted(trusted, {
          thread,
          message,
          run,
          modes: undefined,
          startedThread: false,
        });
        return same ? [foreignMessage(message, "schedule-not-trusted")] : [];
      });
    }),
    /**
     * Everything in a chat that is not the owner's, trusted or the bot's own, oldest first, without
     * what `covered` says the owner already agreed to. The whole chat and not the running turn: the
     * model remembers, old background work comes in without a row, and a provider's helpers share
     * the chat's credential.
     */
    foreignIn: Effect.fn("Peeps.foreignIn")(function* (
      root: Thread,
      covered: (issue: Foreign) => boolean,
    ) {
      const { readOnce, isClean } = start();
      const { issues, links } = yield* readOnce(root, null, Infinity);
      const own = issues.filter((issue) => !covered(issue));
      const behind: Foreign[] = [];
      for (const link of links) {
        if (covered(link.issue)) continue;
        if (!(yield* isClean(root, link, own))) behind.push(link.issue);
      }
      return [...own, ...behind].toSorted((a, b) => a.at - b.at);
    }),
  };
}
