import type { ScheduledTaskWebhookDeliverySummary } from "@t3tools/contracts";

import { resolveBotMood, type BotMoodThread } from "./botMood";

/** The message a call's run starts with; the server builds it from the task and the call. */
export const callMessageId = (
  call: Pick<ScheduledTaskWebhookDeliverySummary, "id" | "taskId">,
): string => `scheduled-task-message:${call.taskId}:webhook:${call.id}`;

type Call = Pick<ScheduledTaskWebhookDeliverySummary, "id" | "taskId" | "receivedAt" | "outcome">;

/** A call's thread is made while the call is taken; a busy machine may need a moment. */
const THREAD_AFTER_CALL_MS = 60_000;

/**
 * The thread each call started. A long transcript comes back without its first message; such a
 * thread is matched by when it was made, oldest first, as the server starts calls one at a time.
 */
export function callThreads<
  T extends { readonly id: string; readonly title: string; readonly createdAt: string },
>(input: {
  readonly calls: readonly Call[];
  /** Threads by the message they began with. */
  readonly byStart: ReadonlyMap<string, T>;
  /** Threads the server started whose first message is not known. */
  readonly unknown: readonly T[];
  readonly title: string;
}): ReadonlyMap<string, T> {
  const found = new Map<string, T>();
  const rest = input.unknown
    .filter((thread) => thread.title === input.title)
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const accepted = input.calls
    .filter((call) => call.outcome === "accepted")
    .toSorted((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  for (const call of accepted) {
    const known = input.byStart.get(callMessageId(call));
    if (known !== undefined) {
      found.set(call.id, known);
      continue;
    }
    const receivedAt = Date.parse(call.receivedAt);
    const index = rest.findIndex((thread) => {
      const after = Date.parse(thread.createdAt) - receivedAt;
      return after >= 0 && after < THREAD_AFTER_CALL_MS;
    });
    if (index >= 0) found.set(call.id, rest.splice(index, 1)[0]!);
  }
  return found;
}

export type CallResult =
  | "started"
  | "working"
  | "needsYou"
  | "finished"
  | "failed"
  | "stopped"
  | "couldNotStart"
  | "refusedOff"
  | "refusedTooMany"
  | "refusedSignature"
  | "ignored"
  | "other";

const REFUSALS: Record<string, CallResult> = {
  dispatch_failed: "couldNotStart",
  disabled: "refusedOff",
  rate_limited: "refusedTooMany",
  rejected_signature: "refusedSignature",
  expired: "ignored",
  filtered: "ignored",
  duplicate: "ignored",
  coalesced: "ignored",
};

/** How a call went. `thread` is the run it started, once that is known on this screen. */
export function callResult(
  call: Pick<ScheduledTaskWebhookDeliverySummary, "outcome">,
  thread: BotMoodThread | null,
  nowMs: number,
): CallResult {
  if (call.outcome !== "accepted") return REFUSALS[call.outcome] ?? "other";
  if (thread === null) return "started";
  const { mood } = resolveBotMood({ connected: true, threads: [thread], nowMs });
  if (mood === "needsYou") return "needsYou";
  if (mood === "working" || mood === "thinking") return "working";
  if (mood === "stuck") return "failed";
  switch (thread.latestRun?.status) {
    case "completed":
      return "finished";
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "stopped";
    default:
      return "started";
  }
}

export type TestCall =
  | { readonly kind: "started" }
  | { readonly kind: "refused"; readonly reason: "off" | "gone" | "busy" | "signature" | "policy" }
  | { readonly kind: "failed"; readonly status: number }
  | { readonly kind: "unreachable" };

const TEST_TIMEOUT_MS = 15_000;

/** Calls the address the way an outside program would: no sign-in, no cookies. */
export async function callWebAddress(
  address: string,
  fetchAddress: typeof fetch = fetch,
): Promise<TestCall> {
  const response = await fetchAddress(address, {
    method: "POST",
    // Plain text needs no extra permission from the browser for another machine's address.
    headers: { "content-type": "text/plain" },
    body: "Test call from T3 Code.",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
  }).catch(() => null);
  if (response === null) return { kind: "unreachable" };
  switch (response.status) {
    case 202:
      return { kind: "started" };
    case 401:
      return { kind: "refused", reason: "signature" };
    case 403:
      return { kind: "refused", reason: "policy" };
    case 404:
      return { kind: "refused", reason: "gone" };
    case 409:
      return { kind: "refused", reason: "off" };
    case 429:
      return { kind: "refused", reason: "busy" };
    default:
      return { kind: "failed", status: response.status };
  }
}
