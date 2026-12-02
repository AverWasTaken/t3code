import type { TimestampFormat } from "@t3tools/contracts/settings";

const DATE_TIME: Intl.DateTimeFormatOptions = {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
};

/** "Fri, Dec 4, 9:00 AM PST": a moment in one zone, with the zone named. */
export function momentText(
  at: number,
  input: {
    readonly timeZone: string;
    readonly timestampFormat: TimestampFormat;
    readonly locale: string;
    readonly now: number;
  },
): string {
  const options: Intl.DateTimeFormatOptions = {
    ...DATE_TIME,
    timeZone: input.timeZone,
    ...(input.timestampFormat === "locale" ? {} : { hour12: input.timestampFormat === "12-hour" }),
  };
  const year = (value: number) =>
    new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: input.timeZone }).format(value);
  // The year only matters when it is not this one.
  if (year(at) !== year(input.now)) options.year = "numeric";
  return new Intl.DateTimeFormat(input.locale, options).format(at);
}
