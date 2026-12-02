import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages, type Msg } from "gt-react";
import { PauseIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";

import { allBotsCommand, clickResult } from "../activity/peepsApi";
import type { PeepsBot } from "../bots/botState";
import { summaryOf } from "./botPause";
import { PERMISSION_COPY as COPY } from "./permissionCopy";

/** Machines with bots whose server knows about pausing: all of their bots, and those paused so. */
const standingAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const ids = key === "" ? [] : (key.split("\n") as EnvironmentId[]);
    const able: EnvironmentId[] = [];
    let running = 0;
    let pausedWithAll = 0;
    for (const id of ids) {
      const answer = AsyncResult.getOrElse(get(summaryOf(id)), () => null);
      if (answer?.state !== "ready" || answer.bots.length === 0) continue;
      able.push(id);
      for (const bot of answer.bots) {
        if (bot.paused === null) running += 1;
        else if (bot.paused.reason === "all") pausedWithAll += 1;
      }
    }
    return { able, running, pausedWithAll };
  }),
);

/** "Pause all bots" on the Bots page, on every machine that is connected. */
export function AllBots({ bots }: { readonly bots: readonly PeepsBot[] }) {
  const m = useMessages();
  const connected = useConnectedEnvironmentIds();
  const identities = useEnvironmentIdentities();
  const key = [...new Set(bots.map((bot) => bot.environmentId))]
    .filter((id) => connected.includes(id))
    .toSorted()
    .join("\n");
  const { able, running, pausedWithAll } = useAtomValue(standingAtom(key));
  const command = useAtomCommand(allBotsCommand, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Msg | string | null>(null);
  if (able.length === 0) return null;
  if (running === 0 && pausedWithAll === 0) return null;

  const click = async (all: "pause-all" | "resume-all") => {
    setBusy(true);
    setProblem(null);
    const missed: string[] = [];
    let denied = false;
    for (const environmentId of able) {
      const result = clickResult(await command({ environmentId, input: all }));
      appAtomRegistry.refresh(summaryOf(environmentId));
      if (result === "denied") denied = true;
      else if (result !== "ok") {
        missed.push(identities.find((entry) => entry.environmentId === environmentId)?.label ?? "");
      }
    }
    setBusy(false);
    if (missed.length > 0) setProblem(COPY.allFailed(missed.join(", ")));
    else if (denied) setProblem(COPY.denied);
  };
  return (
    <>
      {problem === null ? null : (
        <span role="alert" className="min-w-0 truncate text-xs text-destructive-foreground">
          {m(problem)}
        </span>
      )}
      {pausedWithAll === 0 ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void click("resume-all")}
        >
          <PlayIcon />
          {m(COPY.resumeAll)}
        </Button>
      )}
      {running === 0 ? null : (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void click("pause-all")}>
          <PauseIcon />
          {m(COPY.pauseAll)}
        </Button>
      )}
    </>
  );
}
