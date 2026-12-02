import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { botFolderName, isInBotsFolder } from "./botFolder.ts";
import type { PeepsDatabaseError } from "./database.ts";
import { makeHistory, type Foreign } from "./history.ts";
import { mayActIn, runsInChat, type TrustedSchedule } from "./trustedSchedule.ts";
import type { PeepsUpstream, Project, Run, Thread } from "./upstream.ts";

/** Why a thread or a turn does not count as the bot. Shown to the owner and to the agent. */
export type Refusal =
  | "not-a-bot"
  | "unconfirmed"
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
  | "fork-not-clean"
  | "helper-not-clean"
  | "pull-request-watch"
  | "continues-other-work"
  | "unreadable";

export type Verdict =
  | { readonly ok: true; readonly project: Project; readonly thread: Thread }
  | { readonly ok: false; readonly why: Refusal; readonly project: Project | null };

export type BotStanding = "ok" | "not-a-bot" | "unconfirmed" | "moved";

interface IdentityStore {
  /** The folder a bot had when Peeps wrote it down, null for a bot Peeps has not written down. */
  readonly folderOf: (projectId: string) => Effect.Effect<string | null, PeepsDatabaseError>;
  readonly trusted: (
    taskId: string,
  ) => Effect.Effect<TrustedSchedule | undefined, PeepsDatabaseError>;
  /** What the owner agreed to in a chat: the key of a foreign message and its content. */
  readonly covered: (
    threadId: string,
  ) => Effect.Effect<ReadonlyMap<string, string>, PeepsDatabaseError>;
}

const isAgentCommand = (id: string) => id.startsWith("mcp:") || id.startsWith("command:mcp:");
const isScheduleCommand = (id: string) => id.startsWith("scheduled-task:");

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * A project only the owner's app made and changed. Its receipts reach back to `project.create`, or
 * nobody can tell. Clients use a bare uuid; T3 itself only keeps the list of tracked folders.
 */
const ownerMade = (commands: readonly { readonly type: string; readonly id: string }[]): boolean =>
  commands.some((command) => command.type === "project.create") &&
  commands.every((command) => UUID.test(command.id) || command.id.startsWith("project-folders:"));

/** Everything rule 1 asks of the thread's own row. */
function judgeThread(
  thread: Thread,
  startedBySchedule: boolean,
  archivedToo = false,
): Refusal | null {
  if (thread.deletedAt !== null) return "thread-gone";
  if (thread.archivedAt !== null && !archivedToo) return "thread-gone";
  if (thread.linkOrigin != null || thread.delegatedFrom != null) return "from-another-machine";
  if (thread.workflowRun != null) return "not-started-by-you";
  if (thread.historyOrigin === "v1_import") return "not-started-by-you";
  if (thread.guestShare != null) return "shared-with-guests";
  return thread.createdBy === "user" || startedBySchedule ? null : "not-started-by-you";
}

export function makeIdentity(upstream: PeepsUpstream["Service"], store: IdentityStore) {
  const no = (why: Refusal, project: Project | null = null): Verdict => ({
    ok: false,
    why,
    project,
  });

  /** Rule 0: the project is a bot the owner made. */
  const judgeBot = Effect.fn("Peeps.judgeBot")(function* (project: Project) {
    if (project.deleted || project.archived) return "not-a-bot" as const;
    if (!isInBotsFolder(project, upstream.baseDir)) return "not-a-bot" as const;
    const known = yield* store.folderOf(project.id);
    if (known !== null) {
      const same = known === botFolderName(project.workspaceRoot, upstream.baseDir);
      return same ? ("ok" as const) : ("moved" as const);
    }
    // A full-access agent can point any project at any folder.
    const made = ownerMade(yield* upstream.projectCommands(project.id));
    return made ? ("ok" as const) : ("unconfirmed" as const);
  });

  const firstSchedule = Effect.fn("Peeps.firstSchedule")(function* (thread: Thread) {
    const first = (yield* upstream.allRuns(thread.id)).reduce<Run | undefined>(
      (lowest, run) => (lowest === undefined || run.ordinal < lowest.ordinal ? run : lowest),
      undefined,
    );
    if (first === undefined) return undefined;
    const messages = yield* upstream.userMessages(thread.id);
    return messages.find(
      (message) => message.runId === first.id && message.scheduledTaskId !== undefined,
    )?.scheduledTaskId;
  });

  /** Rule 1: the thread is this bot's. */
  const judgeChat = Effect.fn("Peeps.judgeChat")(function* (thread: Thread, archivedToo: boolean) {
    if (thread.lineage.relationshipToParent === "subagent") return "subagent" as const;
    const command = yield* upstream.createdByCommand(thread.id);
    if (command === null || isAgentCommand(command)) return "not-started-by-you" as const;
    const scheduled = isScheduleCommand(command);
    const why = judgeThread(thread, scheduled, archivedToo);
    if (why !== null || !scheduled) return why;
    const taskId = yield* firstSchedule(thread);
    const trusted = taskId === undefined ? undefined : yield* store.trusted(taskId);
    const everStarts =
      trusted !== undefined &&
      [trusted.terms, ...trusted.earlier.map((one) => one.terms)].some(
        (terms) => !runsInChat(terms) && mayActIn(terms, thread),
      );
    return everStarts ? null : ("schedule-not-trusted" as const);
  });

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
    if (bot !== "ok") return no(bot, project);
    if (caller.subagent) return no("subagent", project);
    const why = yield* judgeChat(thread, false);
    return why === null ? ({ ok: true, project, thread } satisfies Verdict) : no(why, project);
  });

  const history = makeHistory(upstream, {
    trusted: store.trusted,
    isBotsChat: (thread) => Effect.map(judgeChat(thread, true), (why) => why === null),
    startedBySchedule: (threadId) =>
      Effect.map(
        upstream.createdByCommand(threadId),
        (command) => command !== null && isScheduleCommand(command),
      ),
  });

  /** Rule 2: what is in the chat that the owner has not written, trusted or agreed to. */
  const foreign = Effect.fn("Peeps.foreign")(function* (thread: Thread) {
    const covered = yield* store.covered(thread.id);
    return yield* history.foreignIn(
      thread,
      (issue: Foreign) => issue.text !== null && covered.get(issue.key) === issue.sha,
    );
  });

  const chatVerdict = Effect.fn("Peeps.chatVerdict")(function* (thread: Thread) {
    const runId = yield* upstream.activeRunId(thread.id);
    if (runId === null) return { runId, why: "no-running-turn" as Refusal };
    const run = yield* upstream.run(thread.id, runId);
    if (run === undefined) return { runId: null, why: "no-running-turn" as Refusal };
    const found = yield* foreign(thread);
    // What the running turn itself holds, then what no click can cover, then anything else.
    const worst =
      found.find((issue) => issue.runId === runId) ?? found.find((issue) => issue.text === null);
    return {
      runId,
      why: worst?.why ?? (found.length > 0 ? ("continues-other-work" as Refusal) : null),
    };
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
    chatVerdict: (thread: Thread) =>
      chatVerdict(thread).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("peeps could not check a chat", { cause }).pipe(
            Effect.as({ runId: null, why: "unreadable" as Refusal }),
          ),
        ),
      ),
    foreign,
    standing: judgeBot,
  };
}
