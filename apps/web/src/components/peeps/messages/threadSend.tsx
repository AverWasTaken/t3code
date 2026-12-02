import type { EnvironmentId, OrchestrationV2TurnItem, ScopedThreadRef } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { Link } from "@tanstack/react-router";
import { msg, part, select, T, Var } from "gt-react";
import type { ReactNode } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { useQuietThreadShell } from "~/state/entities";

import { useBots } from "../bots/botState";
import { botNameFor, botOfThread } from "./threadBots";

export { threadSendTarget } from "./threadBots";

type SendStatus = "inProgress" | "completed" | "failed" | "declined" | "stopped";
interface ToolEntry {
  readonly structuredPayload?: OrchestrationV2TurnItem | undefined;
}

/** For send rows, the thread's shell, titled with the bot's name when the thread is a bot's. */
export function useBotNamedThread(
  shell: EnvironmentThreadShell | null,
  ref: ScopedThreadRef | null,
  entry: ToolEntry,
  sourceEnvironmentId: EnvironmentId,
): { readonly title: string } | null {
  const bots = useBots();
  const viewerThreadId = entry.structuredPayload?.threadId;
  const viewerShell = useQuietThreadShell(
    ref === null || viewerThreadId === undefined
      ? null
      : { environmentId: sourceEnvironmentId, threadId: viewerThreadId },
  );
  // Read rows keep the title: which of a bot's threads was read is the point there.
  if (ref === null || !isThreadSend(entry)) return shell;
  const bot = botNameFor(
    bots,
    { ...ref, projectId: shell?.projectId ?? null },
    viewerThreadId === undefined
      ? null
      : {
          environmentId: sourceEnvironmentId,
          threadId: viewerThreadId,
          projectId: viewerShell?.projectId ?? null,
        },
  );
  return bot === null ? shell : { title: bot.file.name };
}

export const isThreadSend = ({ structuredPayload: item }: ToolEntry): boolean =>
  item?.type === "dynamic_tool" && resolveT3McpToolId(item.toolName) === "t3_thread_send";

export function threadSendLabel<T extends { readonly title: string }>(
  target: T,
  status: SendStatus,
  resolve: MessageResolver,
) {
  const { title } = target;
  return {
    ...target,
    status,
    sends: true as const,
    text: resolve(
      msg`${select(
        { status },
        {
          inProgress: part`Sending a message to ${{ title }}`,
          completed: part`Sent a message to ${{ title }}`,
          failed: part`Failed to send a message to ${{ title }}`,
          declined: part`Declined to send a message to ${{ title }}`,
          stopped: part`Stopped sending a message to ${{ title }}`,
          other: part`Sending a message to ${{ title }}`,
        },
      )}`,
    ),
  };
}

/** Same row as T3's `ThreadReadLabel`. A bot's main chat opens its bot page. */
export function ThreadSendLabel({
  label,
  linked,
  title,
}: {
  readonly label: ScopedThreadRef & { readonly title: string; readonly status: SendStatus };
  readonly linked: boolean;
  /** T3's own title for the row, linked to the thread where that is possible. */
  readonly title: ReactNode;
}) {
  const bots = useBots();
  const bot = botOfThread(bots, {
    environmentId: label.environmentId,
    threadId: label.threadId,
    projectId: null,
  });
  const name =
    linked && bot !== null ? (
      <Link
        to="/bots/$environmentId/$projectId"
        params={{ environmentId: bot.environmentId, projectId: bot.projectId }}
        className={THREAD_LINK_CLASS}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {label.title}
      </Link>
    ) : (
      title
    );
  return (
    <span className="flex min-w-0 gap-1">
      {label.status === "completed" ? (
        <T>
          <span className="shrink-0">Sent a message to</span> <Var>{name}</Var>
        </T>
      ) : label.status === "failed" ? (
        <T>
          <span className="shrink-0">Failed to send a message to</span> <Var>{name}</Var>
        </T>
      ) : label.status === "declined" ? (
        <T>
          <span className="shrink-0">Declined to send a message to</span> <Var>{name}</Var>
        </T>
      ) : label.status === "stopped" ? (
        <T>
          <span className="shrink-0">Stopped sending a message to</span> <Var>{name}</Var>
        </T>
      ) : (
        <T>
          <span className="shrink-0">Sending a message to</span> <Var>{name}</Var>
        </T>
      )}
    </span>
  );
}

/** The look of T3's thread links in tool rows. */
export const THREAD_LINK_CLASS =
  "min-w-0 truncate rounded-sm text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring";
