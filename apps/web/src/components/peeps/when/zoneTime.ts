/** Wall-clock time in a named zone, without a date library: `Intl` knows the zones and their rules. */

export interface WallTime {
  readonly year: number;
  /** 1 to 12. */
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

export interface ZonedInstant {
  readonly at: number;
  /**
   * `skipped`: the clocks jump over this time, so `at` is the same distance after the jump.
   * `repeated`: the clocks go back and this time happens twice; `at` is the first.
   */
  readonly clockChange: "none" | "skipped" | "repeated";
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

export function isTimeZone(timeZone: string): boolean {
  // "+02:00" is a fixed offset, not a place, and would be wrong after the next clock change.
  if (timeZone.trim() === "" || /^[+-]/.test(timeZone.trim())) return false;
  try {
    formatterFor(timeZone.trim());
    return true;
  } catch {
    return false;
  }
}

/** The zone this screen is in. */
export const viewerTimeZone = (): string =>
  new Intl.DateTimeFormat("en-US").resolvedOptions().timeZone;

export function wallTimeAt(at: number, timeZone: string): WallTime {
  const part = new Map(
    formatterFor(timeZone)
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return {
    year: part.get("year")!,
    month: part.get("month")!,
    day: part.get("day")!,
    hour: part.get("hour")!,
    minute: part.get("minute")!,
  };
}

const asUtc = (wall: WallTime) =>
  Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);

const DAY_MS = 24 * 60 * 60 * 1000;

const offsetAt = (at: number, timeZone: string) =>
  asUtc(wallTimeAt(at, timeZone)) - Math.floor(at / 60_000) * 60_000;

/** The instant a wall-clock time happens in a zone. Out-of-range days and hours roll over. */
export function instantOf(wall: WallTime, timeZone: string): ZonedInstant {
  const utc = asUtc(wall);
  // A day on each side is past any one clock change, so these are the offsets around the time.
  const before = offsetAt(utc - DAY_MS, timeZone);
  const after = offsetAt(utc + DAY_MS, timeZone);
  const matches = [...new Set([utc - before, utc - after])].filter(
    (at) => asUtc(wallTimeAt(at, timeZone)) === utc,
  );
  if (matches.length === 0) return { at: utc - before, clockChange: "skipped" };
  return {
    at: Math.min(...matches),
    clockChange: matches.length > 1 ? "repeated" : "none",
  };
}

/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (wall: Pick<WallTime, "year" | "month" | "day">): number =>
  new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();

export function addDays(wall: WallTime, days: number): WallTime {
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days));
  return {
    ...wall,
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export const isRealDate = (year: number, month: number, day: number): boolean => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};
