import { describe, expect, it } from "vite-plus/test";

import { parseReminder, type ParsedReminder } from "./parseWhen";

const LA = "America/Los_Angeles";
/** Wednesday 2 December 2026, 14:00 in Los Angeles. */
const NOW = Date.parse("2026-12-02T14:00:00-08:00");

const read = (text: string, now = NOW, timeZone = LA) => parseReminder(text, { now, timeZone });

function once(text: string, now = NOW, timeZone = LA) {
  const parsed = read(text, now, timeZone);
  if (!parsed.ok) throw new Error(`${text}: ${parsed.problem}`);
  if (parsed.when.kind !== "once") throw new Error(`${text}: repeats`);
  return { at: new Date(parsed.when.at).toISOString(), what: parsed.what, notes: parsed.notes };
}
const local = (iso: string) => new Date(`${iso}:00-08:00`).toISOString();

describe("one time", () => {
  it.each([
    ["Remind me Friday at 9 to call mom", "2026-12-04T09:00", "call mom"],
    ["remind me to call mom on Friday at 9am", "2026-12-04T09:00", "call mom"],
    ["remind me to call mom Fri 9", "2026-12-04T09:00", "call mom"],
    ["Friday call mom at 9", "2026-12-04T09:00", "call mom"],
    ["Please remind me tomorrow at 5:30 pm about the invoice", "2026-12-03T17:30", "the invoice"],
    ["remind me tomorrow morning to water the plants", "2026-12-03T09:00", "water the plants"],
    ["remind me tonight to lock up", "2026-12-02T20:00", "lock up"],
    ["remind me this evening at 7 to lock up", "2026-12-02T19:00", "lock up"],
    ["remind me at noon to eat", "2026-12-03T12:00", "eat"],
    ["remind me at 21:00 to sleep", "2026-12-02T21:00", "sleep"],
    ["remind me at 09:00 to stand up", "2026-12-03T09:00", "stand up"],
    ["remind me on Dec 24 at 6pm to wrap gifts", "2026-12-24T18:00", "wrap gifts"],
    ["remind me on the 24th of December at 18:00 to wrap gifts", "2026-12-24T18:00", "wrap gifts"],
    ["remind me on the 15th at 10 to pay rent", "2026-12-15T10:00", "pay rent"],
    ["remind me 2026-12-24 09:30 to wrap gifts", "2026-12-24T09:30", "wrap gifts"],
    ["remind me 2026-12-24T09:30 to wrap gifts", "2026-12-24T09:30", "wrap gifts"],
    ["remind me next Friday at 9 to call mom", "2026-12-11T09:00", "call mom"],
    ["remind me this Friday at 9 to call mom", "2026-12-04T09:00", "call mom"],
    ["remind me next week to plan", "2026-12-07T09:00", "plan"],
    ["remind me the day after tomorrow at 8 to run", "2026-12-04T08:00", "run"],
    ["set a reminder for Friday at 9: call mom", "2026-12-04T09:00", "call mom"],
    ["Reminder: call mom Friday at 9", "2026-12-04T09:00", "call mom"],
    ["check the build Friday at 9", "2026-12-04T09:00", "check the build"],
    ["Remind me Friday at 9", "2026-12-04T09:00", ""],
    ["can you remind me at 5pm?", "2026-12-02T17:00", ""],
    ["Friday at 9 remind me to call mom", "2026-12-04T09:00", "call mom"],
    ["remind me wed at 3 to call bob", "2026-12-02T15:00", "call bob"],
    ["remind me sat at 9 to mow", "2026-12-05T09:00", "mow"],
    ["remind me mon 9am to pay rent", "2026-12-07T09:00", "pay rent"],
    ["remind me sun to call mom", "2026-12-06T09:00", "call mom"],
    ["remind me Friday @ 5pm to call mom", "2026-12-04T17:00", "call mom"],
    ["remind me tomorrow @3pm to call mom", "2026-12-03T15:00", "call mom"],
    ["remind me tomorrow at 14h to call mom", "2026-12-03T14:00", "call mom"],
    ["dec 24 buy gifts", "2026-12-24T09:00", "buy gifts"],
    ["remind me to call bob wed", "2026-12-09T09:00", "call bob"],
    ["remind me wed call bob", "2026-12-09T09:00", "call bob"],
    ["remind me at 5 central station pickup", "2026-12-02T17:00", "central station pickup"],
    ["remind me Friday at 9 my time to call", "2026-12-04T09:00", "call"],
    ["remind me Friday night to lock up", "2026-12-04T20:00", "lock up"],
    ["remind me Friday night at 11 to lock up", "2026-12-04T23:00", "lock up"],
    ["remind me Friday night at 12 to lock up", "2026-12-05T00:00", "lock up"],
    ["remind me tomorrow night at 12am to lock up", "2026-12-04T00:00", "lock up"],
    ["remind me Friday night at 1 to lock up", "2026-12-05T01:00", "lock up"],
    ["remind me Friday evening at 12 to lock up", "2026-12-05T00:00", "lock up"],
    ["remind me tonight at 1 to lock up", "2026-12-03T01:00", "lock up"],
    ["remind me tonight at 12am to lock up", "2026-12-03T00:00", "lock up"],
    ["remind me Friday next week at 9 to call mom", "2026-12-11T09:00", "call mom"],
    ["remind me next week on Friday at 9 to call mom", "2026-12-11T09:00", "call mom"],
    ["remind me 20 minutes from now to call mom", "2026-12-02T14:20", "call mom"],
    ["remind me to march 3 miles at 5pm", "2026-12-02T17:00", "march 3 miles"],
    ["remind me march 3 at 9 to file", "2027-03-03T09:00", "file"],
  ])("%s", (text, at, what) => {
    expect(once(text)).toMatchObject({ at: local(at), what });
  });

  // Summer time, so these are one hour closer to UTC.
  it.each([
    ["remind me to file taxes by april 15", "2027-04-15T09:00", "file taxes"],
    ["remind me april 15 file taxes", "2027-04-15T09:00", "file taxes"],
    ["remind me of mom's birthday june 3rd", "2027-06-03T09:00", "mom's birthday"],
    ["remind me to renew the passport may 1 2027", "2027-05-01T09:00", "renew the passport"],
  ])("%s", (text, at, what) => {
    expect(once(text)).toMatchObject({ at: new Date(`${at}:00-07:00`).toISOString(), what });
  });

  it("counts elapsed time", () => {
    const after = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
    expect(once("remind me in 20 minutes to check the oven").at).toBe(after(20));
    expect(once("remind me in 20 min to check the oven").at).toBe(after(20));
    expect(once("remind me in an hour to check the oven").at).toBe(after(60));
    expect(once("remind me in half an hour to check the oven").at).toBe(after(30));
    expect(once("remind me in an hour and a half to check the oven").at).toBe(after(90));
    expect(once("remind me in 1 hour 15 minutes to check the oven").at).toBe(after(75));
    expect(once("remind me in 2h to check the oven").at).toBe(after(120));
    expect(once("remind me to check the oven in 20 minutes")).toMatchObject({
      at: after(20),
      what: "check the oven",
    });
  });

  it("keeps the time of day for days, weeks and months", () => {
    expect(once("remind me in 2 days to call").at).toBe(local("2026-12-04T14:00"));
    expect(once("remind me in a week at 9 to call").at).toBe(local("2026-12-09T09:00"));
    expect(once("remind me in a month to call").at).toBe(local("2027-01-02T14:00"));
    const lastDay = Date.parse("2027-01-31T10:00:00-08:00");
    expect(once("remind me in a month to call", lastDay).at).toBe(local("2027-02-28T10:00"));
  });

  it("says which half of the day it guessed", () => {
    expect(once("remind me Friday at 9 to call").notes).toEqual(["assumedAm"]);
    expect(once("remind me Friday at 4 to call")).toMatchObject({
      at: local("2026-12-04T16:00"),
      notes: ["assumedPm"],
    });
    // Without a day it is the next one there is.
    expect(once("remind me at 9 to call")).toMatchObject({
      at: local("2026-12-02T21:00"),
      notes: ["assumedPm"],
    });
    const morning = Date.parse("2026-12-02T08:00:00-08:00");
    expect(once("remind me at 9 to call", morning)).toMatchObject({
      at: local("2026-12-02T09:00"),
      notes: ["assumedAm"],
    });
    expect(once("remind me at 8 to call", morning).at).toBe(local("2026-12-02T20:00"));
    const late = Date.parse("2026-12-02T23:30:00-08:00");
    expect(once("remind me at 11 to call", late).at).toBe(local("2026-12-03T11:00"));
    expect(once("remind me Friday at 9am to call").notes).toEqual([]);
    expect(once("remind me Friday to call").notes).toEqual(["assumedNine"]);
  });

  it("moves a weekday that is over today to next week", () => {
    expect(once("remind me Wednesday at 9 to call").at).toBe(local("2026-12-09T09:00"));
    expect(once("remind me Wednesday at 4pm to call").at).toBe(local("2026-12-02T16:00"));
  });

  it("uses the next year for a date that is over", () => {
    expect(once("remind me March 3 at 9 to file").at).toBe(
      new Date("2027-03-03T09:00:00-08:00").toISOString(),
    );
    expect(once("remind me February 29 at 9 to jump").at).toBe(
      new Date("2028-02-29T09:00:00-08:00").toISOString(),
    );
  });

  it("says when a time is after midnight", () => {
    expect(once("remind me Friday night at 1 to lock up").notes).toEqual(["afterMidnight"]);
    expect(once("remind me Friday night at 11 to lock up").notes).toEqual([]);
  });

  it("leaves another time in the text alone and says so", () => {
    expect(once("remind me tomorrow at 8 to book a table for Saturday at 7")).toMatchObject({
      at: local("2026-12-03T08:00"),
      what: "book a table for Saturday at 7",
      notes: ["assumedAm", "otherTime"],
    });
  });

  it("leaves days that are only talked about alone", () => {
    expect(once("remind me tomorrow at 9 to move it from Monday to Tuesday")).toMatchObject({
      at: local("2026-12-03T09:00"),
      what: "move it from Monday to Tuesday",
    });
    expect(once("remind me Thursday to sun dry tomatoes").at).toBe(local("2026-12-03T09:00"));
    expect(once("remind me at 9 to sit in the sun").what).toBe("sit in the sun");
  });

  it("does not read ordinary words and numbers as times", () => {
    expect(once("remind me Friday at 9 to buy 3 apples").what).toBe("buy 3 apples");
    expect(once("remind me Friday at 9 that Sam sat in the sun").what).toBe("Sam sat in the sun");
    expect(once("remind me at 9 to review PR 12").what).toBe("review PR 12");
    expect(read("remind me to buy 3 apples")).toEqual({ ok: false, problem: "noTime" });
    expect(read("review pull request 47263")).toEqual({ ok: false, problem: "noTime" });
  });
});

describe("clock changes", () => {
  it("means the typed time on the typing person's clock", () => {
    // Berlin is at 23:00 on Wednesday here, so Friday is still the 4th.
    expect(once("remind me Friday at 9 to call", NOW, "Europe/Berlin").at).toBe(
      "2026-12-04T08:00:00.000Z",
    );
    // Tokyo is already on Thursday.
    expect(once("remind me tomorrow at 9 to call", NOW, "Asia/Tokyo").at).toBe(
      "2026-12-04T00:00:00.000Z",
    );
    // Zones that are not whole hours.
    expect(once("remind me tomorrow at 9 to call", NOW, "Asia/Kathmandu").at).toBe(
      "2026-12-04T03:15:00.000Z",
    );
  });

  it("keeps 9 o'clock at 9 o'clock across a change", () => {
    const beforeSpring = Date.parse("2027-03-12T10:00:00-08:00");
    expect(once("remind me in 3 days at 9 to call", beforeSpring).at).toBe(
      "2027-03-15T16:00:00.000Z",
    );
    // Elapsed time stays elapsed time.
    const night = Date.parse("2027-03-14T01:30:00-08:00");
    expect(once("remind me in 1 hour to call", night).at).toBe("2027-03-14T10:30:00.000Z");
  });

  it("moves a time the clocks skip and says so", () => {
    const night = Date.parse("2027-03-13T20:00:00-08:00");
    expect(once("remind me tomorrow at 02:30 to call", night)).toMatchObject({
      at: "2027-03-14T10:30:00.000Z",
      notes: ["skipped"],
    });
  });

  it("takes the first of a time that happens twice and says so", () => {
    const day = Date.parse("2026-10-31T12:00:00-07:00");
    expect(once("remind me tomorrow at 01:30 to call", day)).toMatchObject({
      at: "2026-11-01T08:30:00.000Z",
      notes: ["repeated"],
    });
  });
});

describe("repeating", () => {
  const ALL = [0, 1, 2, 3, 4, 5, 6];
  it.each([
    ["every weekday at 8 check my PRs", [1, 2, 3, 4, 5], "08:00", "check my PRs"],
    ["check my PRs every weekday at 8", [1, 2, 3, 4, 5], "08:00", "check my PRs"],
    ["remind me every day at 9:15am to stretch", ALL, "09:15", "stretch"],
    ["remind me daily at 21:00 to stretch", ALL, "21:00", "stretch"],
    ["remind me every Monday and Thursday at 10 to stretch", [1, 4], "10:00", "stretch"],
    ["remind me on Mondays at 10 to stretch", [1], "10:00", "stretch"],
    ["remind me every weekend at 11 to rest", [0, 6], "11:00", "rest"],
    ["remind me every morning to stretch", ALL, "09:00", "stretch"],
    ["remind me every evening at 7 to stretch", ALL, "19:00", "stretch"],
    ["remind me every week on Tuesday at 3 to plan", [2], "15:00", "plan"],
    ["remind me weekly at 3pm to plan", [3], "15:00", "plan"],
    ["remind me mon-fri at 8 to stretch", [1, 2, 3, 4, 5], "08:00", "stretch"],
    ["remind me every Monday to Friday at 8 to stretch", [1, 2, 3, 4, 5], "08:00", "stretch"],
    ["Monday through Thursday at 8 check my PRs", [1, 2, 3, 4], "08:00", "check my PRs"],
    ["remind me Sat-Mon at 8 to stretch", [0, 1, 6], "08:00", "stretch"],
    ["remind me Friday at 9 every week to plan", [5], "09:00", "plan"],
    ["remind me every Tuesday night to take the trash out", [2], "20:00", "take the trash out"],
    ["remind me every night at 12 to lock up", ALL, "00:00", "lock up"],
    ["remind me every Tuesday night at 1 to lock up", [3], "01:00", "lock up"],
    ["remind me every Monday at 9 to check exceptions", [1], "09:00", "check exceptions"],
    ["remind me every evening to count the tills", ALL, "18:00", "count the tills"],
    ["remind me Monday to Friday to stretch", [1, 2, 3, 4, 5], "09:00", "stretch"],
    ["remind me every day at 9 to get the mail from Bob", ALL, "09:00", "get the mail from Bob"],
  ])("%s", (text, weekdays, time, what) => {
    expect(read(text)).toMatchObject({ ok: true, what, when: { kind: "weekly", weekdays, time } });
  });

  it.each([
    ["every 2 hours check the queue", 2 * 60],
    ["every hour check the queue", 60],
    ["hourly check the queue", 60],
    ["every 30 minutes check the queue", 30],
    ["check the queue every 15 min", 15],
  ])("%s", (text, minutes) => {
    expect(read(text)).toMatchObject({
      ok: true,
      what: "check the queue",
      when: { kind: "interval", everyMs: minutes * 60_000 },
    });
  });

  it("tells a reminder from a job", () => {
    expect(read("remind me every day at 9 to stretch")).toMatchObject({ remind: true });
    expect(read("check my PRs every day at 9")).toMatchObject({ remind: false });
  });
});

describe("what it refuses", () => {
  it.each<[string, Extract<ParsedReminder, { ok: false }>["problem"]]>([
    ["", "noTime"],
    ["remind me to call mom", "noTime"],
    ["remind me today to call mom", "noTime"],
    ["Friday at 9", "noWhat"],
    ["remind me today at 9am to call", "past"],
    ["remind me yesterday to call", "past"],
    ["remind me last Friday to call", "past"],
    ["remind me 2 hours ago to call", "past"],
    ["remind me 2020-01-01 at 9 to call", "past"],
    ["remind me in 0 minutes to call", "past"],
    ["remind me Friday at 25:00 to call", "badTime"],
    ["remind me Friday at 9:75 to call", "badTime"],
    ["remind me Friday at 13pm to call", "badTime"],
    ["remind me Friday at 0am to call", "badTime"],
    ["remind me February 30 at 9 to call", "badDate"],
    ["remind me 2027-02-29 at 9 to call", "badDate"],
    ["remind me on the 35th at 9 to call", "badDate"],
    ["remind me on 3/4 at 9 to call", "slashDate"],
    ["remind me every 10 seconds to blink", "tooOften"],
    ["remind me in 50 years to call", "tooFar"],
    ["remind me in 99999999 hours to call", "tooFar"],
    ["remind me every other day at 9 to call", "repeat"],
    ["remind me every month to pay rent", "repeat"],
    ["remind me every 3 days at 9 to call", "repeat"],
    ["remind me every day at 9 until Friday to call", "repeat"],
    ["remind me Monday and Friday at 9 to call", "repeat"],
    ["every 2 hours at 9 check the queue", "repeat"],
    ["remind me every hour between 9 and 5 to stretch", "repeat"],
    ["remind me every 2 hours from 9 to 5 to stretch", "repeat"],
    ["remind me Friday at 9am UTC to call", "zone"],
    ["remind me Friday at 9 est to call", "zone"],
    ["remind me Friday at 9 eastern to call", "zone"],
    ["remind me a week from Friday to call", "unclear"],
    ["remind me in 2 weeks on Friday to call", "unclear"],
    ["remind me each day at 9am and 5pm to take pills", "unclear"],
    ["remind me on 5 at 9 to call", "unclear"],
    ["remind me before 5pm to call", "unclear"],
    ["remind me 10 minutes before 5pm to call", "unclear"],
    ["remind me an hour before 5pm to leave", "unclear"],
    ["remind me 30 minutes before my 3pm meeting", "unclear"],
    ["remind me 2 days before Friday to call", "unclear"],
    ["remind me the day before Friday at 9 to call", "unclear"],
    ["remind me to change my flight from Friday to Sunday", "unclear"],
    ["remind me every weekday at 8 and 5 to stretch", "unclear"],
    ["remind me at 5:30 and 6 to stretch", "unclear"],
    ["remind me tomorrow at 5-6 to stretch", "unclear"],
    ["remind me on the 1st and 15th to pay rent", "unclear"],
    ["remind me 12.5 at 9 to call", "slashDate"],
    ["remind me Friday at 9 London time to call", "zone"],
    ["remind me 5.12. at 9 to call", "slashDate"],
  ])("%s", (text, problem) => {
    expect(read(text)).toEqual({ ok: false, problem });
  });
});
