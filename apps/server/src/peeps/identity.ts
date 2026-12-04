import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { botFolderName, isInBotsFolder } from "./botFolder.ts";
import type { PeepsDatabaseError } from "./database.ts";
import type { PeepsUpstream, Project, Thread } from "./upstream.ts";

/** Why a thread is not the bot's. Shown to the agent, and on the bot's Activity tab. */
export const REFUSALS = [
  "not-a-bot",
  "unconfirmed",
  "moved",
  "thread-gone",
  "subagent",
  "not-started-by-you",
  "from-another-machine",
  "unreadable",
] as const;
export type Refusal = (typeof REFUSALS)[number];

export type Verdict =
  | { readonly ok: true; readonly project: Project; readonly thread: Thread }
  | { readonly ok: false; readonly why: Refusal; readonly project: Project | null };

export type BotStanding = "ok" | "not-a-bot" | "unconfirmed" | "moved";

interface IdentityStore {
  /** The folder a bot had when Peeps wrote it down, null for a bot Peeps has not written down. */
  readonly folderOf: (projectId: string) => Effect.Effect<string | null, PeepsDatabaseError>;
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

/** What the thread's own row says. T3 names an agent's schedule as the agent's, so that one is told. */
function judgeThread(thread: Thread, startedBySchedule: boolean): Refusal | null {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return "thread-gone";
  if (thread.lineage.relationshipToParent === "subagent") return "subagent";
  if (thread.linkOrigin != null || thread.delegatedFrom != null) return "from-another-machine";
  if (thread.workflowRun != null) return "not-started-by-you";
  if (thread.historyOrigin === "v1_import") return "not-started-by-you";
  return thread.createdBy === "user" || startedBySchedule ? null : "not-started-by-you";
}

/**
 * Who a thread belongs to, and nothing about what is written in it: whatever comes into a bot's
 * chat, the chat stays the bot's.
 */
export function makeIdentity(upstream: PeepsUpstream["Service"], store: IdentityStore) {
  const no = (why: Refusal, project: Project | null = null): Verdict => ({
    ok: false,
    why,
    project,
  });

  /** The project is a bot the owner made. */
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

  /** The thread is one the owner or one of this bot's schedules started. */
  const judgeChat = Effect.fn("Peeps.judgeChat")(function* (thread: Thread) {
    const command = yield* upstream.createdByCommand(thread.id);
    if (command === null || isAgentCommand(command)) return "not-started-by-you" as const;
    return judgeThread(thread, isScheduleCommand(command));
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
    const why = yield* judgeChat(thread);
    return why === null ? ({ ok: true, project, thread } satisfies Verdict) : no(why, project);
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
    standing: judgeBot,
  };
}
