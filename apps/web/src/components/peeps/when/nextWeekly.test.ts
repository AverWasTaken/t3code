import { expect, it } from "vite-plus/test";

import { nextWeeklyAt } from "./nextWeekly";
import { momentText } from "./whenText";
import { instantOf, isTimeZone, wallTimeAt } from "./zoneTime";

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
const WEEKDAYS = [1, 2, 3, 4, 5];

it("finds the next time on the machine's clock", () => {
  const friday = Date.parse("2026-12-04T12:00:00-08:00");
  expect(
    iso(nextWeeklyAt({ weekdays: WEEKDAYS, time: "08:00" }, "America/Los_Angeles", friday)),
  ).toBe("2026-12-07T16:00:00.000Z");
  // Saturday morning in Tokyo already: the weekday is the machine's.
  expect(iso(nextWeeklyAt({ weekdays: [6], time: "08:00" }, "Asia/Tokyo", friday))).toBe(
    "2026-12-04T23:00:00.000Z",
  );
});

it("keeps the clock time across a clock change", () => {
  const before = Date.parse("2027-03-13T12:00:00-08:00");
  expect(iso(nextWeeklyAt({ weekdays: [0], time: "08:00" }, "America/Los_Angeles", before))).toBe(
    "2027-03-14T15:00:00.000Z",
  );
});

it("knows real zones from made-up ones", () => {
  expect(isTimeZone("Europe/Berlin")).toBe(true);
  expect(isTimeZone("UTC")).toBe(true);
  expect(isTimeZone("Berlin")).toBe(false);
  expect(isTimeZone("+02:00")).toBe(false);
  expect(isTimeZone(" ")).toBe(false);
});

it.each([
  "America/Los_Angeles",
  "Europe/Berlin",
  "Asia/Kathmandu",
  "Australia/Lord_Howe",
  "Pacific/Apia",
  "America/Sao_Paulo",
])("turns a wall time in %s into the instant it came from", (zone) => {
  for (let day = 0; day < 366; day += 1) {
    const at = Date.UTC(2026, 0, 1 + day, 13, 37);
    expect(instantOf(wallTimeAt(at, zone), zone).at).toBe(at);
  }
});

it("names the zone, and the year when it is another one", () => {
  const format = {
    timestampFormat: "24-hour",
    locale: "en-US",
    now: Date.UTC(2026, 11, 2),
  } as const;
  const at = Date.parse("2026-12-04T09:00:00-08:00");
  expect(momentText(at, { ...format, timeZone: "America/Los_Angeles" })).toBe(
    "Fri, Dec 4, 09:00 PST",
  );
  expect(momentText(at, { ...format, timeZone: "Europe/Berlin" })).toContain("18:00");
  expect(
    momentText(at + 365 * 86_400_000, { ...format, timeZone: "America/Los_Angeles" }),
  ).toContain("2027");
});
