import type { ActivityItem } from "./peepsApi";

/** The same thing in the same chat, again and again, is one line with its newest time. */
export function joinRepeats(items: readonly ActivityItem[]) {
  const joined: { readonly item: ActivityItem; times: number }[] = [];
  for (const item of items) {
    const last = joined.at(-1);
    const repeats =
      last !== undefined &&
      last.item.kind === item.kind &&
      last.item.result === item.result &&
      last.item.threadId === item.threadId;
    if (repeats) last.times += 1;
    else joined.push({ item, times: 1 });
  }
  return joined;
}
