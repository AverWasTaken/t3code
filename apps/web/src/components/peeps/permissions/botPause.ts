import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { useConnectedEnvironmentIds } from "~/state/environments";

import { botsSummaryQuery, type BotPause } from "../activity/peepsApi";
import type { PeepsBot } from "../bots/botState";

export const summaryOf = (environmentId: EnvironmentId) =>
  botsSummaryQuery({ environmentId, input: {} });

/** Whether a bot is paused. Null also when its machine can't say. */
export function useBotPause(bot: PeepsBot): BotPause | null {
  const connected = useConnectedEnvironmentIds().includes(bot.environmentId);
  const answer = AsyncResult.getOrElse(useAtomValue(summaryOf(bot.environmentId)), () => null);
  if (!connected || answer?.state !== "ready") return null;
  return answer.bots.find((entry) => entry.projectId === bot.projectId)?.paused ?? null;
}
