import { expect, it } from "vite-plus/test";

import { parseCron } from "./cron";

const ALL = [0, 1, 2, 3, 4, 5, 6];

it.each([
  ["0 9 * * *", ALL, "09:00"],
  ["30 8 * * 1-5", [1, 2, 3, 4, 5], "08:30"],
  ["0 8 * * MON,wed", [1, 3], "08:00"],
  ["0 8 * * 7", [0], "08:00"],
  ["5 23 * * 5-7", [0, 5, 6], "23:05"],
  ["@daily", ALL, "00:00"],
  ["@weekly", [0], "00:00"],
])("%s", (text, weekdays, time) => {
  expect(parseCron(text)).toEqual({ ok: true, when: { kind: "weekly", weekdays, time } });
});

it.each([
  ["*/15 * * * *", 15],
  ["* * * * *", 1],
  ["0 * * * *", 60],
  ["@hourly", 60],
  ["0 */6 * * *", 360],
])("%s", (text, minutes) => {
  expect(parseCron(text)).toEqual({
    ok: true,
    when: { kind: "interval", everyMs: minutes * 60_000 },
  });
});

it.each([
  ["", "shape"],
  ["0 9 * *", "shape"],
  ["0 9 * * * *", "shape"],
  ["@yearly", "shape"],
  ["0 25 * * *", "value"],
  ["61 9 * * *", "value"],
  ["0 9 * * 8", "value"],
  ["0 9 * * fry", "value"],
  ["0 9 * * 5-1", "value"],
  ["*/0 * * * *", "value"],
  ["0 $(x) * * *", "value"],
  // Real cron, but not something T3's scheduler can keep.
  ["0 9,17 * * *", "unsupported"],
  ["0 9-17 * * *", "unsupported"],
  ["0 9 1 * *", "unsupported"],
  ["0 9 * 1 *", "unsupported"],
  ["*/7 * * * *", "unsupported"],
  ["0 */5 * * *", "unsupported"],
  ["*/15 * * * 1-5", "unsupported"],
  ["0 9 * * */2", "unsupported"],
])("refuses %s", (text, problem) => {
  expect(parseCron(text)).toEqual({ ok: false, problem });
});
