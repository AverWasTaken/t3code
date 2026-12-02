import { addDays, instantOf, wallTimeAt, weekdayOf } from "./zoneTime";

/** The next time a weekly schedule on a clock in `timeZone` comes up. */
export function nextWeeklyAt(
  weekly: { readonly weekdays: readonly number[]; readonly time: string },
  timeZone: string,
  now: number,
): number | null {
  const [hour, minute] = weekly.time.split(":").map(Number) as [number, number];
  const today = wallTimeAt(now, timeZone);
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const day = addDays(today, ahead);
    if (!weekly.weekdays.includes(weekdayOf(day))) continue;
    const { at } = instantOf({ ...day, hour, minute }, timeZone);
    if (at > now) return at;
  }
  return null;
}
