import type { RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { PeepsDatabaseError } from "./database.ts";
import { botFolderName, isBotProject } from "./botFolder.ts";
import { mayActIn, saysWhatWasTrusted, type TrustedSchedule } from "./trustedSchedule.ts";
import type {
  AgentCommand,
  ContextTransfer,
  Message,
  PeepsUpstream,
  Project,
  Run,
  Thread,
  UpstreamReadError,
} from "./upstream.ts";

/** Why a thread or a turn does not count as the bot. Shown to the owner and to the agent. */
export type Refusal =
  | "not-a-bot"
  | "moved"
  | "thread-gone"
  | "subagent"
  | "not-started-by-you"
  | "from-another-machine"
  | "shared-with-guests"
  | "schedule-not-trusted"
  | "no-running-turn"
  | "another-agent-wrote"
  | "queue-edited-by-agent"
  | "answered-by-agent"
  | "merged-by-agent"
  | "pull-request-watch"
  | "continues-other-work"
  | "unreadable";

export type Verdict =
  | { readonly ok: true; readonly project: Project; readonly thread: Thread }
  | { readonly ok: false; readonly why: Refusal; readonly project: Project | null };

interface IdentityStore {
  /** The folder a bot had when Peeps first saw it, null for a bot Peeps has not seen. */
  readonly folderOf: (projectId: string) => Effect.Effect<string | null, PeepsDatabaseError>;
  readonly trusted: (
    taskId: string,
  ) => Effect.Effect<TrustedSchedule | undefined, PeepsDatabaseError>;
}

const isAgentCommand = (id: string) => id.startsWith("mcp:") || id.startsWith("command:mcp:");
const isScheduleCommand = (id: string) => id.startsWith("scheduled-task:");

/** Everything rule 1 asks of the thread's own row. */
export function judgeThread(thread: Thread, startedBySchedule: boolean): Refusal | null {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return "thread-gone";
  if (thread.linkOrigin != null || thread.delegatedFrom != null) return "from-another-machine";
  if (thread.workflowRun != null) return "not-started-by-you";
  if (thread.historyOrigin === "v1_import") return "not-started-by-you";
  if (thread.guestShare != null) return "shared-with-guests";
  return thread.createdBy === "user" || startedBySchedule ? null : "not-started-by-you";
}

type MessageKind =
  | { readonly kind: "owner" }
  | { readonly kind: "answer"; readonly questionId: string }
  | { readonly kind: "schedule"; readonly taskId: string }
  | { readonly kind: "continuation"; readonly parentRunId: RunId | null }
  | { readonly kind: "refused"; readonly why: Refusal };

const ANSWER = "async-answer:";
const FEEDBACK = "approval-feedback:";

/**
 * The thread's own background work. Not `monitor`: any agent can put a pull request watch on any
 * thread, and its message quotes what strangers wrote.
 */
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
  if (
    message.senderThreadId !== undefined ||
    message.linkedSender !== undefined ||
    message.workflowScript !== undefined
  ) {
    return refused("another-agent-wrote");
  }
  if (message.context?.guest !== undefined) return refused("shared-with-guests");
  if (message.notification?.source.kind === "monitor") return refused("pull-request-watch");
  if (message.scheduledTaskId !== undefined) {
    return message.notification === undefined && message.delegatedCompletion === undefined
      ? { kind: "schedule", taskId: message.scheduledTaskId }
      : refused("another-agent-wrote");
  }
  if (message.createdBy === "user") {
    // The owner's Resume: T3 writes its own notice into the owner's empty message.
    if (
      run.manualContinuationOfRunId !== undefined &&
      message.notification?.source.kind === "system" &&
      (message.creationSource === "web" || message.creationSource === "mobile")
    ) {
      return { kind: "owner" };
    }
    if (
      message.notification !== undefined ||
      message.delegatedCompletion !== undefined ||
      message.idleCompaction !== undefined
    ) {
      return refused("another-agent-wrote");
    }
    if (message.creationSource === "web" || message.creationSource === "mobile") {
      return { kind: "owner" };
    }
    if (message.creationSource !== "server") return refused("another-agent-wrote");
    if (message.id.startsWith(FEEDBACK)) return { kind: "owner" };
    return message.id.startsWith(ANSWER)
      ? { kind: "answer", questionId: message.id.slice(ANSWER.length) }
      : refused("another-agent-wrote");
  }
  if (message.createdBy !== "agent") return refused("another-agent-wrote");
  if (message.creationSource !== "server" && message.creationSource !== "provider") {
    return refused("another-agent-wrote");
  }
  if (message.delegatedCompletion !== undefined) {
    return { kind: "continuation", parentRunId: message.delegatedCompletion.parentRunId };
  }
  const continued = run.restartContinuationOfRunId ?? run.usageLimitContinuationOfRunId;
  if (continued !== undefined) return { kind: "continuation", parentRunId: continued };
  if (message.idleCompaction !== undefined) return { kind: "continuation", parentRunId: null };
  const source = message.notification?.source.kind;
  return source !== undefined && OWN_WORK.has(source)
    ? { kind: "continuation", parentRunId: null }
    : refused("another-agent-wrote");
}

const MAX_HISTORY = 1000;
const MAX_LINKS = 20;
const EDIT = "queued-run.edit";
const ANSWERED = "runtime-request.respond";

const millis = DateTime.toEpochMillis;

/** Context that T3 itself carries into a run: model switches and the thread's own helpers. */
const OWN_TRANSFERS: ReadonlySet<string> = new Set([
  "provider_handoff",
  "subagent_spawn",
  "subagent_result",
]);

const mergedByAgent = (transfer: ContextTransfer) =>
  !OWN_TRANSFERS.has(transfer.type) && transfer.createdBy !== "user";

export function makeIdentity(upstream: PeepsUpstream["Service"], store: IdentityStore) {
  const no = (why: Refusal, project: Project | null = null): Verdict => ({
    ok: false,
    why,
    project,
  });

  const judgeBot = Effect.fn("Peeps.judgeBot")(function* (project: Project) {
    if (!isBotProject(project, upstream.baseDir)) return "not-a-bot" as const;
    const known = yield* store.folderOf(project.id);
    const folder = botFolderName(project.workspaceRoot, upstream.baseDir);
    // A full-access agent can point any project at any folder, so a bot keeps the one it started with.
    return known === null || known === folder ? null : ("moved" as const);
  });

  const trustedIn = Effect.fn("Peeps.trustedIn")(function* (taskId: string, thread: Thread) {
    const trusted = yield* store.trusted(taskId);
    if (trusted === undefined) return undefined;
    const task = yield* upstream.task(taskId);
    return mayActIn(trusted, task, thread) ? trusted : undefined;
  });

  const firstSchedule = Effect.fn("Peeps.firstSchedule")(function* (thread: Thread) {
    const first = (yield* upstream.allRuns(thread.id)).reduce<Run | undefined>(
      (lowest, run) => (lowest === undefined || run.ordinal < lowest.ordinal ? run : lowest),
      undefined,
    );
    if (first === undefined) return undefined;
    const messages = yield* upstream.userMessages(thread.id, [first.id]);
    return messages.toSorted((a, b) => millis(a.createdAt) - millis(b.createdAt))[0]
      ?.scheduledTaskId;
  });

  /** Rule 1: the thread is this bot's. */
  const threadVerdict = Effect.fn("Peeps.threadVerdict")(function* (
    threadId: ThreadId,
    caller: { readonly subagent: boolean },
  ) {
    const thread = yield* upstream.thread(threadId);
    if (thread === null) return no("thread-gone");
    const project = yield* upstream.project(thread.projectId);
    if (project === null) return no("not-a-bot");
    const bot = yield* judgeBot(project);
    if (bot === "not-a-bot") return no(bot);
    if (bot !== null) return no(bot, project);
    if (caller.subagent || thread.lineage.relationshipToParent === "subagent") {
      return no("subagent", project);
    }
    const command = yield* upstream.createdByCommand(threadId);
    if (command === null || isAgentCommand(command)) return no("not-started-by-you", project);
    const scheduled = isScheduleCommand(command);
    const why = judgeThread(thread, scheduled);
    if (why !== null) return no(why, project);
    if (scheduled) {
      const taskId = yield* firstSchedule(thread);
      if (taskId === undefined || (yield* trustedIn(taskId, thread)) === undefined) {
        return no("schedule-not-trusted", project);
      }
    }
    return { ok: true, project, thread } satisfies Verdict;
  });

  const answeredByAgent = Effect.fn("Peeps.answeredByAgent")(function* (
    threadId: ThreadId,
    since: number,
  ) {
    const answers = yield* upstream.agentCommands(threadId, [ANSWERED]);
    return answers.some((answer) => !(answer.at < since));
  });

  /** An agent may rewrite a queued message, and the row still says the owner wrote it. */
  const editedByAgent = Effect.fn("Peeps.editedByAgent")(function* (
    threadId: ThreadId,
    run: Run,
    messages: readonly Message[],
  ) {
    const edits = yield* upstream.agentCommands(threadId, [EDIT]);
    if (edits.length === 0) return false;
    const runs = yield* upstream.allRuns(threadId);
    return messages.some((message) => {
      // Moving a message out of the queue gives its row a new date; the run it waited in keeps the old one.
      const queuedAt = runs
        .filter((run) => run.userMessageId === message.id)
        .map((run) => millis(run.requestedAt));
      const since = Math.min(millis(message.createdAt), ...queuedAt);
      // It waited until the run started, or until it was moved into the run.
      const until = Math.max(
        run.startedAt === null ? Infinity : millis(run.startedAt),
        millis(message.createdAt),
      );
      return edits.some((edit: AgentCommand) => !(edit.at < since) && !(edit.at > until));
    });
  });

  /** One run's own messages, without what it continues. Null when nothing is wrong. */
  const judgeMessages = Effect.fn("Peeps.judgeMessages")(function* (
    thread: Thread,
    run: Run,
    messages: readonly Message[],
  ) {
    const continues = new Set<RunId | null>();
    const refused = (why: Refusal) => ({ why, continues });
    if (messages.length === 0) return refused("no-running-turn");
    for (const message of messages) {
      const kind = messageKind(message, run);
      if (kind.kind === "refused") return refused(kind.why);
      if (kind.kind === "continuation") continues.add(kind.parentRunId);
      if (kind.kind === "schedule") {
        const trusted = yield* trustedIn(kind.taskId, thread);
        if (trusted === undefined || !saysWhatWasTrusted(trusted, message)) {
          return refused("schedule-not-trusted");
        }
      }
      if (kind.kind === "answer") {
        const question = yield* upstream.question(thread.id, kind.questionId);
        if (
          question === undefined ||
          (yield* answeredByAgent(thread.id, millis(question.createdAt)))
        ) {
          return refused("answered-by-agent");
        }
      }
    }
    if (run.manualContinuationOfRunId !== undefined) continues.add(run.manualContinuationOfRunId);
    if (yield* answeredByAgent(thread.id, millis(run.requestedAt))) {
      return refused("answered-by-agent");
    }
    if (yield* editedByAgent(thread.id, run, messages)) return refused("queue-edited-by-agent");
    const transfers = yield* upstream.contextTransfers(thread.id);
    const merged = transfers
      .filter((transfer) => transfer.targetRunId === run.id)
      .some(mergedByAgent);
    return merged ? refused("merged-by-agent") : { why: null, continues };
  });

  /**
   * Work with no link to the run that started it, such as a finished background command: every run
   * that has started could have left it, so all of them have to be clean. Not by `ordinal`, which is
   * given when a message is queued: any agent may move its message ahead of the owner's.
   */
  const historyIsClean = Effect.fn("Peeps.historyIsClean")(function* (thread: Thread, run: Run) {
    const newest = yield* upstream.newestRuns(thread.id, MAX_HISTORY + 1);
    if (newest.length > MAX_HISTORY) return false;
    const earlier = newest.filter((other) => other.id !== run.id && other.startedAt !== null);
    if (earlier.length === 0) return true;
    if ((yield* upstream.agentCommands(thread.id, [EDIT, ANSWERED])).length > 0) return false;
    if ((yield* upstream.contextTransfers(thread.id)).some(mergedByAgent)) return false;
    const messages = yield* upstream.userMessages(
      thread.id,
      earlier.map((other) => other.id),
    );
    for (const other of earlier) {
      const own = messages.filter((message) => message.runId === other.id);
      if (own.length === 0) return false;
      for (const message of own) {
        const kind = messageKind(message, other);
        if (kind.kind === "refused") return false;
        if (kind.kind !== "schedule") continue;
        const trusted = yield* trustedIn(kind.taskId, thread);
        if (trusted === undefined || !saysWhatWasTrusted(trusted, message)) return false;
      }
    }
    return true;
  });

  type Judged = Map<RunId, Refusal | null>;
  const runIsClean: (
    thread: Thread,
    run: Run,
    depth: number,
    judged: Judged,
  ) => Effect.Effect<Refusal | null, PeepsDatabaseError | UpstreamReadError> = Effect.fn(
    "Peeps.runIsClean",
  )(function* (thread: Thread, run: Run, depth: number, judged: Judged) {
    const before = judged.get(run.id);
    if (before !== undefined) return before;
    // Until it is known, a run that leads back to itself is not clean.
    judged.set(run.id, "continues-other-work");
    const messages = yield* upstream.userMessages(thread.id, [run.id]);
    const { why, continues } = yield* judgeMessages(thread, run, messages);
    if (why !== null) {
      judged.set(run.id, why);
      return why;
    }
    for (const parentId of continues) {
      if (parentId === null) {
        if (!(yield* historyIsClean(thread, run))) return "continues-other-work";
        continue;
      }
      if (parentId === run.id) continue;
      const parent = depth >= MAX_LINKS ? undefined : yield* upstream.run(thread.id, parentId);
      if (parent === undefined) return "continues-other-work";
      if ((yield* runIsClean(thread, parent, depth + 1, judged)) !== null) {
        return "continues-other-work";
      }
    }
    judged.set(run.id, null);
    return null;
  });

  /** Rule 2: everything in the running turn comes from the owner or from something the owner trusted. */
  const turnVerdict = Effect.fn("Peeps.turnVerdict")(function* (thread: Thread) {
    const runId = yield* upstream.activeRunId(thread.id);
    if (runId === null) return { runId: null, why: "no-running-turn" as Refusal };
    const run = yield* upstream.run(thread.id, runId);
    if (run === undefined) return { runId: null, why: "no-running-turn" as Refusal };
    // Claude's own helpers call with the chat's credential. One that an earlier, spoiled turn left
    // working would otherwise act in the owner's next turn.
    if (
      (yield* upstream.hasEarlierHelpers(thread.id, run)) &&
      !(yield* historyIsClean(thread, run))
    ) {
      return { runId, why: "continues-other-work" as Refusal };
    }
    return { runId, why: yield* runIsClean(thread, run, 0, new Map()) };
  });

  return {
    threadVerdict: (threadId: ThreadId, caller: { readonly subagent: boolean }) =>
      threadVerdict(threadId, caller).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("peeps could not check a thread", { cause }).pipe(
            Effect.as(no("unreadable")),
          ),
        ),
      ),
    turnVerdict: (thread: Thread) =>
      turnVerdict(thread).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("peeps could not check a turn", { cause }).pipe(
            Effect.as({ runId: null, why: "unreadable" as Refusal }),
          ),
        ),
      ),
    isBot: (project: Project) => judgeBot(project).pipe(Effect.map((why) => why === null)),
  };
}
