import {
  addDays,
  instantOf,
  isRealDate,
  wallTimeAt,
  weekdayOf,
  type WallTime,
  type ZonedInstant,
} from "./zoneTime";

/** When something runs, in the shapes T3's scheduler keeps. */
export type When =
  | { readonly kind: "once"; readonly at: number }
  /** `time` is HH:MM on the clock of the machine the bot runs on. 0 = Sunday. */
  | { readonly kind: "weekly"; readonly weekdays: readonly number[]; readonly time: string }
  | { readonly kind: "interval"; readonly everyMs: number };

/** Something guessed or changed while reading, said out loud before saving. */
export type WhenNote =
  | "assumedAm"
  | "assumedPm"
  | "assumedNine"
  | "skipped"
  | "repeated"
  | "afterMidnight"
  | "otherTime";

export type WhenProblem =
  | "noTime"
  | "noWhat"
  | "past"
  | "badTime"
  | "badDate"
  | "slashDate"
  | "zone"
  | "unclear"
  | "tooOften"
  | "tooFar"
  | "repeat";

export type ParsedReminder =
  | {
      readonly ok: true;
      readonly when: When;
      /** Empty for a bare "remind me Friday at 9". */
      readonly what: string;
      /** True for "remind me ...": the bot tells, it does not do. */
      readonly remind: boolean;
      readonly notes: readonly WhenNote[];
    }
  | { readonly ok: false; readonly problem: WhenProblem };

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
};
const MINUTE_MS = 60_000;
const MAX_AHEAD_MS = 10 * 366 * 24 * 60 * MINUTE_MS;

const WEEKDAY =
  "(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)s?";
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const COUNT = `(?:\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join("|")})`;
const UNIT = "(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|[mhdw])";
const END = "(?![\\p{L}\\p{N}])";
const AT = "(?:at |by |around |@ ?)";
const ZONE =
  "(?:utc|gmt|[ecmp][sd]?t|akst|akdt|hst|cet|cest|bst|ist|jst|kst|aest|aedt|(?:eastern|pacific|central|mountain)(?: time|(?=[\\s.!?]*$| (?:to|that|about) )))";

const indexOfName = (names: readonly string[], text: string) =>
  names.findIndex((name) => name.startsWith(text.toLowerCase().slice(0, 3)));
const weekdayIndex = (text: string) => indexOfName(WEEKDAYS, text);
const countOf = (text: string) => NUMBER_WORDS[text.toLowerCase()] ?? Number(text);

type Unit = "second" | "minute" | "hour" | "day" | "week" | "month" | "year";
function unitOf(text: string): Unit {
  const unit = text.toLowerCase();
  if (unit.startsWith("s")) return "second";
  if (unit.startsWith("mo")) return "month";
  if (unit.startsWith("m")) return "minute";
  if (unit.startsWith("h")) return "hour";
  if (unit.startsWith("d")) return "day";
  if (unit.startsWith("w")) return "week";
  return "year";
}

type DayPart = "morning" | "afternoon" | "evening" | "night";
const PART_HOUR: Record<DayPart, number> = { morning: 9, afternoon: 15, evening: 18, night: 20 };

type Day =
  | { readonly kind: "offset"; readonly days: number; readonly named: "today" | "other" }
  | { readonly kind: "weekday"; readonly weekday: number; readonly next: boolean }
  | { readonly kind: "nextWeek" }
  | { readonly kind: "months"; readonly months: number }
  | { readonly kind: "ofMonth"; readonly day: number }
  | {
      readonly kind: "date";
      readonly year: number | null;
      readonly month: number;
      readonly day: number;
    };

interface Clock {
  readonly hour: number;
  readonly minute: number;
  /** "9" without am or pm, which could be either. */
  readonly open: boolean;
}

/** One stretch of time words found in the text. */
interface Region {
  readonly start: number;
  end: number;
  relativeMs?: number;
  /** "in 2 days" keeps the time of day unless one is named. */
  keepsClock?: boolean;
  day?: Day;
  part?: DayPart;
  clock?: Clock;
  every?: { weekdays?: readonly number[]; everyMs?: number };
  problem?: WhenProblem;
}

type Matcher = readonly [RegExp, (match: RegExpExecArray, region: Region) => boolean];

/** Returns false to leave the words alone. */
function setDay(region: Region, day: Day): boolean {
  if (region.day !== undefined || region.every !== undefined) return false;
  region.day = day;
  return true;
}

function setClock(region: Region, clock: Clock | null): boolean {
  if (region.clock !== undefined || region.relativeMs !== undefined) return false;
  if (clock === null) region.problem ??= "badTime";
  else region.clock = clock;
  return true;
}

function clockOf(hourText: string, minuteText: string | undefined, half: string | undefined) {
  const hour = Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  if (minute > 59) return null;
  if (half === undefined) {
    if (hour > 23) return null;
    // "09:00" and "21:00" are written the 24-hour way; "9" and "9:00" may be either half.
    return { hour, minute, open: hour >= 1 && hour <= 12 && !hourText.startsWith("0") };
  }
  if (hour < 1 || hour > 12) return null;
  const afternoon = half.toLowerCase().startsWith("p");
  return { hour: (hour % 12) + (afternoon ? 12 : 0), minute, open: false };
}

const TIME_FOLLOWS =
  /^[\s,]*(?:(?:at|@|by|around)\s*\d|\d|noon|midnight|morning|afternoon|evening|night)/iu;
const ASIDE_FOLLOWS = /^[\s,.!?]*(?:$|(?:to|that|about)\s)/iu;

/** Whether words that are also ordinary ones ("sat", "march") stand where a time would. */
function meantAsTime(match: RegExpExecArray): boolean {
  const before = match.input.slice(0, match.index);
  const after = match.input.slice(match.index + match[0].length);
  if (/\bthe\s+$/iu.test(before)) return false;
  return TIME_FOLLOWS.test(after) || /^[\s.!?]*$/u.test(after) || startsTheTime(before);
}

/** True right at the start, or right after "remind me". */
const startsTheTime = (before: string) =>
  /(?:^|remind me|reminder(?: for)?)[\s:,]*$/iu.test(before);

const sticky = (source: string) => new RegExp(source, "iuy");

const MATCHERS: readonly Matcher[] = [
  // Already over.
  [
    sticky(`(?:yesterday|last (?:night|week|month|year|${WEEKDAY})|${COUNT} ${UNIT} ago)${END}`),
    (_match, region) => {
      region.problem ??= "past";
      return true;
    },
  ],
  // Repeats the scheduler has no shape for.
  [
    sticky(
      `(?:every other|every second|every (?:month|year|quarter)|monthly|yearly|annually|every ${COUNT} (?:days|weeks|months|years)|every (?:first|last|\\d+(?:st|nd|rd|th)))${END}`,
    ),
    (match, region) => {
      if (/^every (?:1|one) /i.test(match[0])) return false;
      region.problem ??= "repeat";
      return true;
    },
  ],
  [
    sticky(`(?:every|each) (?:(${COUNT}) ?)?(seconds?|secs?|minutes?|mins?|hours?|hrs?)${END}`),
    (match, region) => {
      if (region.every !== undefined || region.day !== undefined) return false;
      const count = match[1] === undefined ? 1 : countOf(match[1]);
      const unit = unitOf(match[2]!);
      const unitMs = unit === "second" ? 1000 : unit === "minute" ? MINUTE_MS : 60 * MINUTE_MS;
      const everyMs = Math.round(count * unitMs);
      if (everyMs < MINUTE_MS) region.problem ??= "tooOften";
      region.every = { everyMs };
      return true;
    },
  ],
  [
    sticky(`hourly${END}`),
    (_match, region) => {
      if (region.every !== undefined || region.day !== undefined) return false;
      region.every = { everyMs: 60 * MINUTE_MS };
      return true;
    },
  ],
  [
    sticky(
      `(?:(?:every|each) (?:single )?(day|weekday|workday|week ?day|weekend|week|morning|afternoon|evening|night)|(daily|weekly|on weekdays|on workdays|weekdays|on weekends|weekends))${END}`,
    ),
    (match, region) => {
      const word = (match[1] ?? match[2]!).toLowerCase();
      // "Friday at 9 every week"
      if (region.day?.kind === "weekday" && /^week(?:ly)?$/.test(word)) {
        region.every = { weekdays: [region.day.weekday] };
        delete region.day;
        return true;
      }
      if (region.every !== undefined || region.day !== undefined) return false;
      if (/workday|week ?day/.test(word)) region.every = { weekdays: [1, 2, 3, 4, 5] };
      else if (word.includes("weekend")) region.every = { weekdays: [0, 6] };
      // Which day is filled in by "on Monday", or by today.
      else if (word.startsWith("week")) region.every = {};
      else region.every = { weekdays: [0, 1, 2, 3, 4, 5, 6] };
      if (word in PART_HOUR) region.part = word as DayPart;
      return true;
    },
  ],
  [
    sticky(
      `(?:(?:every|each|on|from) )?(${WEEKDAY}) ?(?:-|–|to|thru|through|till|until) ?(${WEEKDAY})${END}`,
    ),
    (match, region) => {
      if (region.day !== undefined || region.every !== undefined) return false;
      const from = weekdayIndex(match[1]!);
      const count = ((weekdayIndex(match[2]!) - from + 7) % 7) + 1;
      // "move it from Monday to Tuesday" talks about days, it does not ask to repeat.
      const asksToRepeat =
        /^(?:every|each) /i.test(match[0]) ||
        /[-–]/u.test(match[0]) ||
        TIME_FOLLOWS.test(match.input.slice(match.index + match[0].length)) ||
        (startsTheTime(match.input.slice(0, match.index)) &&
          !/ (?:sun|mon|wed|sat)$/.test(match[0]));
      if (!asksToRepeat || count === 1) return false;
      region.every = {
        weekdays: Array.from({ length: count }, (_, index) => (from + index) % 7).toSorted(
          (a, b) => a - b,
        ),
      };
      return true;
    },
  ],
  [
    sticky(`(?:(?:every|each|on) )?(${WEEKDAY}(?:(?:, ?| and | & |, and | or )${WEEKDAY})*)${END}`),
    (match, region) => {
      const words = match[0].toLowerCase();
      const names = [...match[1]!.matchAll(new RegExp(WEEKDAY, "giu"))].map(([name]) => name);
      // "on Mondays" repeats; "thus" and "sat" as plain words are not days.
      const plural = names.every((name) => /days$/i.test(name));
      const repeats = /^(?:every|each) /.test(words) || (plural && names.length > 0);
      const short = names.some((name) => /^(?:sun|sat|wed|mon)$/i.test(name));
      if (
        short &&
        !/^(?:every|each|on) /.test(words) &&
        !/[A-Z]/.test(match[1]![0]!) &&
        !meantAsTime(match)
      ) {
        return false;
      }
      const days = [...new Set(names.map(weekdayIndex))].toSorted((a, b) => a - b);
      if (repeats || (region.every !== undefined && region.every.weekdays === undefined)) {
        if (region.day !== undefined) return false;
        if (region.every?.weekdays !== undefined || region.every?.everyMs !== undefined) {
          return false;
        }
        region.every = { weekdays: days };
        return true;
      }
      if (days.length > 1) {
        region.problem ??= "repeat";
        return true;
      }
      if (region.day?.kind === "nextWeek") {
        region.day = { kind: "weekday", weekday: days[0]!, next: true };
        return true;
      }
      return setDay(region, { kind: "weekday", weekday: days[0]!, next: false });
    },
  ],
  [
    sticky(`(?:on )?(next|this|coming|this coming) (${WEEKDAY})${END}`),
    (match, region) =>
      setDay(region, {
        kind: "weekday",
        weekday: weekdayIndex(match[2]!),
        next: match[1]!.toLowerCase() === "next",
      }),
  ],
  [
    sticky(`next week${END}`),
    (_match, region) => {
      if (region.day?.kind === "weekday") {
        region.day = { ...region.day, next: true };
        return true;
      }
      return setDay(region, { kind: "nextWeek" });
    },
  ],
  [
    // "a week from Friday" counts from a day, which is easy to get wrong by a week.
    sticky(`${COUNT} ${UNIT} (?:from|after) (?!now${END})`),
    (_match, region) => {
      region.problem ??= "unclear";
      return true;
    },
  ],
  [
    sticky(`(${COUNT}) ?(minutes?|mins?|hours?|hrs?) from now${END}`),
    (match, region) => {
      if (region.day || region.clock || region.every || region.relativeMs !== undefined) {
        return false;
      }
      const size = unitOf(match[2]!) === "minute" ? MINUTE_MS : 60 * MINUTE_MS;
      region.relativeMs = Math.round(countOf(match[1]!) * size);
      return true;
    },
  ],
  [
    sticky(
      `in (${COUNT}|half an) ?(${UNIT})(?:(?:,? and | )(a half|half|${COUNT})(?: ?(${UNIT}))?)?${END}`,
    ),
    (match, region) => {
      if (region.day || region.clock || region.every || region.relativeMs !== undefined) {
        return false;
      }
      const unit = unitOf(match[2]!);
      const count = /^half/i.test(match[1]!) ? 0.5 : countOf(match[1]!);
      const extraCount = match[3];
      const half = extraCount !== undefined && /half/i.test(extraCount);
      // "in an hour and a half" is fine; "in 2 hours 5" is not a length of time.
      if (extraCount !== undefined && match[4] === undefined && !half) return false;
      if (unit === "second" || unit === "minute" || unit === "hour") {
        const size = (name: Unit) =>
          name === "second" ? 1000 : name === "minute" ? MINUTE_MS : 60 * MINUTE_MS;
        let length = count * size(unit);
        if (half) length += size(unit) / 2;
        else if (extraCount !== undefined) length += countOf(extraCount) * size(unitOf(match[4]!));
        region.relativeMs = Math.round(length);
        return true;
      }
      if (extraCount !== undefined) return false;
      if (!Number.isInteger(count)) {
        region.problem ??= "badDate";
        return true;
      }
      region.keepsClock = true;
      if (unit === "day" || unit === "week") {
        return setDay(region, {
          kind: "offset",
          days: count * (unit === "week" ? 7 : 1),
          named: "other",
        });
      }
      return setDay(region, { kind: "months", months: count * (unit === "year" ? 12 : 1) });
    },
  ],
  [
    sticky(`(?:the )?day after tomorrow${END}`),
    (_match, region) => setDay(region, { kind: "offset", days: 2, named: "other" }),
  ],
  [
    sticky(`(?:tomorrow|tmrw|tmr)${END}`),
    (_match, region) => setDay(region, { kind: "offset", days: 1, named: "other" }),
  ],
  [
    sticky(`(?:tonight|this (morning|afternoon|evening))${END}`),
    (match, region) => {
      if (!setDay(region, { kind: "offset", days: 0, named: "today" })) return false;
      region.part = (match[1]?.toLowerCase() as DayPart | undefined) ?? "night";
      return true;
    },
  ],
  [
    sticky(`(?:later )?today${END}`),
    (_match, region) => setDay(region, { kind: "offset", days: 0, named: "today" }),
  ],
  [
    sticky(`(?:on )?(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:t(?=\\d)|${END})`),
    (match, region) =>
      setDay(region, {
        kind: "date",
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
      }),
  ],
  [
    // 3/4 is March 4 to some and April 3 to others.
    sticky(
      `(?:on )?\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})${END}|(?:on )?\\d{1,2}\\.\\d{1,2}(?:\\.|(?= (?:at|@) ))|(?:on )?\\d{1,2}/\\d{1,2}${END}`,
    ),
    (_match, region) => {
      region.problem ??= "slashDate";
      return true;
    },
  ],
  [
    sticky(`(?:on )?(${MONTH})\\.? (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?${END}`),
    (match, region) =>
      // "march 3 miles" and "you may 2" are not dates; the other months are no ordinary words.
      (!/^(?:mar(?:ch)?|may)$/.test(match[1]!) ||
        /^on |\d(?:st|nd|rd|th)|\d{4}$/i.test(match[0]) ||
        TIME_FOLLOWS.test(match.input.slice(match.index + match[0].length)) ||
        ASIDE_FOLLOWS.test(match.input.slice(match.index + match[0].length))) &&
      setDay(region, {
        kind: "date",
        year: match[3] === undefined ? null : Number(match[3]),
        month: indexOfName(MONTHS, match[1]!) + 1,
        day: Number(match[2]),
      }),
  ],
  [
    sticky(
      `(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\\.?(?:,? (\\d{4}))?${END}`,
    ),
    (match, region) =>
      setDay(region, {
        kind: "date",
        year: match[3] === undefined ? null : Number(match[3]),
        month: indexOfName(MONTHS, match[2]!) + 1,
        day: Number(match[1]),
      }),
  ],
  [
    sticky(`(?:on )?the (\\d{1,2})(?:st|nd|rd|th)${END}`),
    (match, region) => setDay(region, { kind: "ofMonth", day: Number(match[1]) }),
  ],
  [
    sticky(`${AT}?(noon|midday|midnight)${END}`),
    (match, region) =>
      setClock(region, {
        hour: match[1]!.toLowerCase() === "midnight" ? 0 : 12,
        minute: 0,
        open: false,
      }),
  ],
  [
    sticky(`${AT}?(\\d{1,2})(?::(\\d{2}))? ?(a\\.?m\\.?|p\\.?m\\.?)${END}`),
    (match, region) => setClock(region, clockOf(match[1]!, match[2], match[3])),
  ],
  [
    sticky(`${AT}?(\\d{1,2}):(\\d{2})(?::00)?${END}`),
    (match, region) => setClock(region, clockOf(match[1]!, match[2], undefined)),
  ],
  [
    sticky(`${AT}(\\d{1,2})(?: o['’]clock)?${END}(?![:.]\\d)`),
    (match, region) => setClock(region, clockOf(match[1]!, undefined, undefined)),
  ],
  [
    sticky(`${AT}(\\d{1,2})h(\\d{2})?${END}`),
    (match, region) => {
      const clock = clockOf(match[1]!, match[2], undefined);
      return setClock(region, clock === null ? null : { ...clock, open: false });
    },
  ],
  [
    sticky(`on \\d{1,2}(?=,? (?:at|@) )`),
    (_match, region) => {
      region.problem ??= "unclear";
      return true;
    },
  ],
  [
    sticky(`(\\d{1,2}) o['’]clock${END}`),
    (match, region) => setClock(region, clockOf(match[1]!, undefined, undefined)),
  ],
  [
    // "Friday 9", but not a number on its own.
    sticky(`(\\d{1,2})${END}(?![:./%-])`),
    (match, region) =>
      (region.day !== undefined || region.every?.weekdays !== undefined) &&
      region.keepsClock !== true
        ? setClock(region, clockOf(match[1]!, undefined, undefined))
        : false,
  ],
  [
    sticky(`(?:in the |at )?(morning|afternoon|evening|night)s?${END}`),
    (match, region) => {
      if (region.part !== undefined) return false;
      if ((region.day ?? region.every ?? region.clock) === undefined) return false;
      region.part = match[1]!.toLowerCase() as DayPart;
      return true;
    },
  ],
  [sticky(`(?:my|local|our) time${END}`), (_match, region) => region.clock !== undefined],
  [
    sticky(`\\p{L}+ time${END}`),
    (match, region) => {
      // "9 London time"
      if (region.clock === undefined || !/^\p{Lu}/u.test(match[0])) return false;
      region.problem ??= "zone";
      return true;
    },
  ],
  [
    sticky(`\\(?${ZONE}\\)?${END}`),
    (_match, region) => {
      if (region.clock === undefined) return false;
      // Reading "9 EST" as 9 here would be hours off.
      region.problem ??= "zone";
      return true;
    },
  ],
];

const GAP = /(?:[\s,]|(?:and|on|the|then)(?![\p{L}\p{N}]))*/iuy;

function regionAt(text: string, start: number): Region | null {
  const region: Region = { start, end: start };
  let at = start;
  for (;;) {
    let matched = false;
    for (const [pattern, apply] of MATCHERS) {
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (match === null || match[0].length === 0) continue;
      if (!apply(match, region)) continue;
      at += match[0].length;
      region.end = at;
      matched = true;
      break;
    }
    if (!matched) break;
    GAP.lastIndex = at;
    at += GAP.exec(text)?.[0].length ?? 0;
  }
  return region.end > start ? region : null;
}

function regionsIn(text: string): Region[] {
  const regions: Region[] = [];
  let at = 0;
  while (at < text.length) {
    const boundary = at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!);
    const region = boundary ? regionAt(text, at) : null;
    if (region === null) at += 1;
    else {
      regions.push(region);
      at = region.end;
    }
  }
  return regions;
}

const PREFIX =
  /^\s*(?:(?:hey|hi|ok(?:ay)?|please|pls|can you|could you|will you|would you)[\s,]+)*(remind me|set (?:me )?a reminder|reminder)\b[\s:,]*(?:for\s+(?=\S))?/iu;
const JOINER = /^(?:[\s,.:;-]+|(?:to|that|about|for|of)\s+)*/iu;

/** The text with the time words taken out. */
function whatOf(text: string, used: readonly Region[], prefixEnd: number): string {
  let rest = "";
  let at = prefixEnd;
  for (const region of used) {
    rest += `${text.slice(at, region.start).replace(/(?:^|\s)(?:on|at|by|for|from)\s*$/iu, " ")} `;
    at = region.end;
  }
  rest += text.slice(at);
  return rest
    .replace(/\s+/g, " ")
    .replace(prefixEnd > 0 ? JOINER : /^[\s,.:;-]+/u, "")
    .replace(/[\s,;:-]+$/u, "")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

/**
 * The half of the day a bare "9" most likely means on a day that is not today. "Friday night at 1"
 * is already Saturday, which is the `shift`.
 */
function closeClock(
  clock: Clock,
  part: DayPart | undefined,
): { clock: Clock; shift: 0 | 1; notes: WhenNote[] } {
  const half = clock.hour % 12;
  const late =
    (part === "night" && (clock.open ? half < 5 : clock.hour < 5)) ||
    (part === "evening" && (clock.open ? half === 0 : clock.hour === 0));
  if (late) {
    return { clock: { ...clock, hour: half, open: false }, shift: 1, notes: ["afterMidnight"] };
  }
  if (!clock.open) return { clock, shift: 0, notes: [] };
  if (part !== undefined) {
    const hour = part === "morning" ? half : half + 12;
    return { clock: { ...clock, hour, open: false }, shift: 0, notes: [] };
  }
  const afternoon = clock.hour === 12 || clock.hour <= 6;
  return {
    clock: { ...clock, hour: afternoon ? half + 12 : half, open: false },
    shift: 0,
    notes: [afternoon ? "assumedPm" : "assumedAm"],
  };
}

function monthsLater(wall: WallTime, months: number): WallTime {
  const index = wall.year * 12 + (wall.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { ...wall, year, month, day: Math.min(wall.day, last) };
}

type Resolved = { when: When; notes: WhenNote[] } | { problem: WhenProblem };

function resolveRepeat(region: Region, now: number, timeZone: string): Resolved {
  const { weekdays, everyMs } = region.every!;
  if (everyMs !== undefined) {
    if (region.clock !== undefined || region.part !== undefined) return { problem: "repeat" };
    return { when: { kind: "interval", everyMs }, notes: [] };
  }
  const notes: WhenNote[] = [];
  let clock = region.clock;
  let shift = 0;
  if (clock === undefined) {
    clock = { hour: region.part ? PART_HOUR[region.part] : 9, minute: 0, open: false };
    if (region.part === undefined) notes.push("assumedNine");
  } else {
    const closed = closeClock(clock, region.part);
    clock = closed.clock;
    shift = closed.shift;
    notes.push(...closed.notes);
  }
  return {
    when: {
      kind: "weekly",
      weekdays: (weekdays ?? [weekdayOf(wallTimeAt(now, timeZone))])
        .map((day) => (day + shift) % 7)
        .toSorted((a, b) => a - b),
      time: `${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}`,
    },
    notes,
  };
}

function resolveOnce(region: Region, now: number, timeZone: string): Resolved {
  const notes: WhenNote[] = [];
  const done = (instant: ZonedInstant): Resolved => {
    if (instant.at <= now) return { problem: "past" };
    if (instant.at - now > MAX_AHEAD_MS) return { problem: "tooFar" };
    if (instant.clockChange !== "none") notes.push(instant.clockChange);
    return { when: { kind: "once", at: instant.at }, notes };
  };
  if (region.relativeMs !== undefined) {
    return done({ at: now + region.relativeMs, clockChange: "none" });
  }
  const today = wallTimeAt(now, timeZone);
  const day = region.day;
  const atClock = (base: WallTime, clock: Pick<Clock, "hour" | "minute">, shift = 0) =>
    instantOf({ ...addDays(base, shift), hour: clock.hour, minute: clock.minute }, timeZone);

  // Today, or no day at all: "at 9" is the next 9 o'clock there is.
  if (day === undefined || (day.kind === "offset" && day.named === "today")) {
    const isToday = day !== undefined;
    const clock = region.clock;
    if (clock === undefined) {
      if (region.part === undefined) return { problem: "noTime" };
      return done(atClock(today, { hour: PART_HOUR[region.part], minute: 0 }));
    }
    const half = clock.hour % 12;
    // "tonight at 1" is after midnight.
    const closed = region.part === undefined ? null : closeClock(clock, region.part);
    const shift = closed?.shift ?? 0;
    if (closed) notes.push(...closed.notes);
    const hours = closed ? [closed.clock.hour] : clock.open ? [half, half + 12] : [clock.hour];
    const days = isToday ? [shift] : [shift, shift + 1];
    for (const offset of days) {
      for (const hour of hours) {
        const instant = atClock(addDays(today, offset), { hour, minute: clock.minute });
        if (instant.at <= now) continue;
        if (clock.open && region.part === undefined) {
          notes.push(hour < 12 ? "assumedAm" : "assumedPm");
        }
        return done(instant);
      }
    }
    return { problem: "past" };
  }

  let clock: Pick<Clock, "hour" | "minute">;
  let shift = 0;
  if (region.clock !== undefined) {
    const closed = closeClock(region.clock, region.part);
    clock = closed.clock;
    shift = closed.shift;
    notes.push(...closed.notes);
  } else if (region.part !== undefined) {
    clock = { hour: PART_HOUR[region.part], minute: 0 };
  } else if (region.keepsClock === true) {
    clock = today;
  } else {
    clock = { hour: 9, minute: 0 };
    notes.push("assumedNine");
  }

  switch (day.kind) {
    case "offset":
      return done(atClock(addDays(today, day.days), clock, shift));
    case "months":
      if (day.months > 120) return { problem: "tooFar" };
      return done(atClock(monthsLater(today, day.months), clock, shift));
    case "nextWeek": {
      const untilMonday = (8 - weekdayOf(today)) % 7 || 7;
      return done(atClock(addDays(today, untilMonday), clock, shift));
    }
    case "weekday": {
      let ahead = (day.weekday - weekdayOf(today) + 7) % 7;
      if (day.next) {
        // "next Friday" is the Friday of next week; weeks start on Monday.
        const mondayOffset = (weekdayOf(today) + 6) % 7;
        ahead = 7 - mondayOffset + ((day.weekday + 6) % 7);
      }
      const instant = atClock(addDays(today, ahead), clock, shift);
      return done(instant.at > now ? instant : atClock(addDays(today, ahead + 7), clock, shift));
    }
    case "ofMonth": {
      if (day.day < 1 || day.day > 31) return { problem: "badDate" };
      for (let month = 0; month < 3; month += 1) {
        const base = monthsLater({ ...today, day: 1 }, month);
        if (!isRealDate(base.year, base.month, day.day)) continue;
        const instant = atClock({ ...base, day: day.day }, clock, shift);
        if (instant.at > now) return done(instant);
      }
      return { problem: "badDate" };
    }
    case "date": {
      const year = day.year ?? today.year;
      const { month } = day;
      if (day.year !== null) {
        if (!isRealDate(year, month, day.day)) return { problem: "badDate" };
        return done(atClock({ ...today, year, month, day: day.day }, clock, shift));
      }
      // Without a year it is the next one there is; February 29 may be a few years away.
      for (let ahead = 0; ahead <= 8; ahead += 1) {
        if (!isRealDate(year + ahead, month, day.day)) continue;
        const instant = atClock(
          { ...today, year: year + ahead, month, day: day.day },
          clock,
          shift,
        );
        if (instant.at > now) return done(instant);
      }
      return { problem: "badDate" };
    }
  }
}

const hasDayAndTime = (region: Region) =>
  region.relativeMs !== undefined ||
  region.every !== undefined ||
  (region.day !== undefined && region.clock !== undefined);

const LIMITED_REPEAT =
  /(?<![\p{L}])(?:(?:until|till|starting|except|for the next)(?![\p{L}])|between\s+\d|from\s+(?:\d|noon|midnight))/iu;
/** Only these words between two time phrases means both belong to the same time. */
const JOINS_TIMES =
  /^(?:[\s,&@–-]|(?:and|or|on|at|then|to|till|until|through|thru)(?![\p{L}]))*$/iu;
/** A bare number after the time: "at 8 and 5", "the 1st and 15th". */
const SECOND_NUMBER =
  /^\s*(?:,|&|-|–|and|or)\s*(?:the\s+|at\s+)?\d{1,2}(?:st|nd|rd|th|:\d{2})?(?![\p{L}\p{N}])/iu;
/** "10 minutes before 5pm": the reminder would come at 5pm, which is too late. */
const BEFORE = /(?<![\p{L}])before(?:\s+(?:my|the|our))?\s*$/iu;

/**
 * Reads "Remind me Friday at 9 to call mom". English only. `now` and `timeZone` are the
 * viewer's, so a time means what the person typing it means.
 */
export function parseReminder(
  text: string,
  context: { readonly now: number; readonly timeZone: string },
): ParsedReminder {
  const prefix = PREFIX.exec(text);
  const prefixEnd = prefix?.[0].length ?? 0;
  const regions = regionsIn(text).filter((region) => region.start >= prefixEnd);
  if (regions.length === 0) return { ok: false, problem: "noTime" };

  const first = regions[0]!;
  const last = regions.at(-1)!;
  let used: Region[];
  if (prefix !== null && first.start === prefixEnd) {
    used = [first];
  } else {
    const atEnd = /^[\s.,!?]*$/u.test(text.slice(last.end));
    const chosen = atEnd ? last : first;
    const other = chosen === last ? first : last;
    // "Friday call mom at 9": the day and the time stand apart.
    const pair =
      other !== chosen &&
      !hasDayAndTime(chosen) &&
      !hasDayAndTime(other) &&
      (chosen.day === undefined) !== (other.day === undefined);
    used = pair ? [first, last] : [chosen];
  }

  const merged: Region = { ...used[0]!, ...used[1], start: used[0]!.start };
  const problem = used.find((region) => region.problem !== undefined)?.problem;
  if (problem !== undefined) return { ok: false, problem };
  const what = whatOf(text, used, prefixEnd);
  if (merged.every !== undefined && LIMITED_REPEAT.test(what)) {
    return { ok: false, problem: "repeat" };
  }
  // A second time phrase right beside the one used ("9am and 5pm") was part of what was meant.
  const unread = regions.some(
    (region) =>
      !used.includes(region) &&
      used.some((one) =>
        JOINS_TIMES.test(
          region.start > one.end
            ? text.slice(one.end, region.start)
            : text.slice(region.end, one.start),
        ),
      ),
  );
  if (
    unread ||
    used.some(
      (region) =>
        SECOND_NUMBER.test(text.slice(region.end)) || BEFORE.test(text.slice(0, region.start)),
    )
  ) {
    return { ok: false, problem: "unclear" };
  }
  const resolved = merged.every
    ? resolveRepeat(merged, context.now, context.timeZone)
    : resolveOnce(merged, context.now, context.timeZone);
  if ("problem" in resolved) return { ok: false, problem: resolved.problem };
  // "Friday at 9 remind me to call mom"
  const inner = prefix === null ? PREFIX.exec(what) : null;
  const subject = (inner === null ? what : whatOf(what, [], inner[0].length)).replace(
    /^[?!.]+$/u,
    "",
  );
  const remind = prefix !== null || inner !== null;
  if (subject.length === 0 && !remind) return { ok: false, problem: "noWhat" };
  const notes = [...resolved.notes];
  if (regions.some((region) => !used.includes(region))) notes.push("otherTime");
  return { ok: true, when: resolved.when, what: subject, remind, notes };
}
