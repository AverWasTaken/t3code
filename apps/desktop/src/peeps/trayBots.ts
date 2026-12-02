/** Asks the server on this computer. Null when it can't be reached or is older. */
export type ServerRequest = (method: "GET" | "POST", path: string) => Promise<unknown>;

export interface TrayBots {
  readonly running: number;
  readonly pausedWithAll: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Null also for an answer that isn't ours: an older server sends the app's page for this address. */
export async function readBots(request: ServerRequest): Promise<TrayBots | null> {
  const answer = await request("GET", "/api/peeps/bots").catch(() => null);
  if (!isRecord(answer) || answer.peeps !== 1 || !Array.isArray(answer.bots)) return null;
  const pauses = answer.bots.map((bot: unknown) => (isRecord(bot) ? bot.paused : undefined));
  return {
    running: pauses.filter((pause) => pause === null).length,
    pausedWithAll: pauses.filter((pause) => isRecord(pause) && pause.reason === "all").length,
  };
}

export async function switchBots(
  request: ServerRequest,
  click: "pause-all" | "resume-all",
): Promise<boolean> {
  const answer = await request("POST", `/api/peeps/${click}`).catch(() => null);
  return isRecord(answer) && answer.peeps === 1 && answer.result === "ok";
}
