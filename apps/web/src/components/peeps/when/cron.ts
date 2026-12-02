import type { When } from "./parseWhen";

export type CronProblem = "shape" | "value" | "unsupported";

export type CronResult =
  | { readonly ok: true; readonly when: When }
  | { readonly ok: false; readonly problem: CronProblem };

const NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MACROS: Record<string, string> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
};

const fail = (problem: CronProblem): CronResult => ({ ok: false, problem });

function number(text: string, max: number): number | null {
  if (!/^\d{1,2}$/.test(text)) return null;
  const value = Number(text);
  return value <= max ? value : null;
}

/** Days of the week as 0 to 6; null when a part is not a day. */
function weekdaysOf(field: string): readonly number[] | null {
  const day = (text: string) => {
    const named = NAMES.indexOf(text);
    return named >= 0 ? named : number(text, 7);
  };
  const days = new Set<number>();
  for (const part of field.split(",")) {
    const [from, to, ...rest] = part.split("-");
    const start = day(from ?? "");
    const end = to === undefined ? start : day(to);
    if (start === null || end === null || rest.length > 0 || end < start) return null;
    for (let value = start; value <= end; value += 1) days.add(value % 7);
  }
  return [...days].toSorted((a, b) => a - b);
}

/**
 * Reads the cron lines T3's scheduler can really keep: one time on some weekdays, or every N
 * minutes or hours. Anything else is refused instead of running at other times than it says.
 */
export function parseCron(text: string): CronResult {
  const trimmed = text.trim().toLowerCase();
  const fields = (MACROS[trimmed] ?? trimmed).split(/\s+/);
  if (fields.length !== 5) return fail("shape");
  const [minuteField, hourField, dayField, monthField, weekdayField] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (fields.some((field) => !/^[\d*,/a-z-]+$/.test(field))) return fail("value");
  if (dayField !== "*" || monthField !== "*") return fail("unsupported");

  if (weekdayField === "*") {
    const everyMinutes =
      hourField !== "*"
        ? null
        : minuteField === "*"
          ? 1
          : minuteField.startsWith("*/")
            ? number(minuteField.slice(2), 59)
            : number(minuteField, 59) === null
              ? null
              : 60;
    if (everyMinutes !== null) {
      // "*/7" starts over each hour, which an even interval does not.
      if (everyMinutes === 0) return fail("value");
      if (60 % everyMinutes !== 0) return fail("unsupported");
      return { ok: true, when: { kind: "interval", everyMs: everyMinutes * 60_000 } };
    }
    if (hourField.startsWith("*/")) {
      const hours = number(hourField.slice(2), 23);
      if (hours === null || hours === 0 || number(minuteField, 59) === null) return fail("value");
      if (24 % hours !== 0) return fail("unsupported");
      return { ok: true, when: { kind: "interval", everyMs: hours * 60 * 60_000 } };
    }
  }

  if (/[*,/-]/.test(minuteField) || /[*,/-]/.test(hourField)) return fail("unsupported");
  const minute = number(minuteField, 59);
  const hour = number(hourField, 23);
  if (minute === null || hour === null) return fail("value");
  if (weekdayField.includes("/") || /\*./.test(weekdayField)) return fail("unsupported");
  const weekdays = weekdayField === "*" ? [0, 1, 2, 3, 4, 5, 6] : weekdaysOf(weekdayField);
  if (weekdays === null) return fail("value");
  return {
    ok: true,
    when: {
      kind: "weekly",
      weekdays,
      time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    },
  };
}
