import { describe, expect, it } from "vite-plus/test";

import { isAbove, parsePolicy, policyText, PRESETS } from "./policy.ts";

describe("permissions as text", () => {
  it("reads back what it wrote, and names a preset", () => {
    for (const preset of Object.values(PRESETS)) {
      expect(parsePolicy(policyText(preset))).toEqual({ ok: true, policy: preset });
    }
    expect(
      parsePolicy(
        "# mine\r\nhighest-permissions: auto\n\n messages : nobody\nschedules: confirmed\nturns-a-day: 5",
      ),
    ).toEqual({
      ok: true,
      policy: {
        preset: "custom",
        mode: "auto",
        messages: "nobody",
        schedules: "confirmed",
        turnsADay: 5,
      },
    });
  });

  it("takes nothing it does not know", () => {
    const good = policyText(PRESETS.normal);
    const bad = (text: string) => {
      const parsed = parsePolicy(text);
      return parsed.ok ? "ok" : [parsed.problem, parsed.name, parsed.line];
    };
    expect(bad("")).toEqual(["missing", "highest-permissions", 0]);
    expect(bad(good.replace("auto", "autos"))).toEqual(["value", "highest-permissions", 1]);
    expect(bad(good.replace("auto", "AUTO"))).toEqual(["value", "highest-permissions", 1]);
    expect(bad(`${good}admin: yes`)).toEqual(["unknown", "admin", 5]);
    expect(bad(`${good}messages: anyone`)).toEqual(["twice", "messages", 5]);
    expect(bad(good.replace("messages: ask\n", ""))).toEqual(["missing", "messages", 0]);
    for (const turns of ["0", "-1", "1e3", "99999", "", "5001", "1.5", "Infinity"]) {
      expect(bad(good.replace("150", turns))).toEqual(["value", "turns-a-day", 4]);
    }
    expect(bad(`${good}__proto__: x`)).toEqual(["unknown", "__proto__", 5]);
    expect(bad(`${good}constructor: x`)).toEqual(["unknown", "constructor", 5]);
  });

  it("counts a mode it does not know as the highest", () => {
    expect(isAbove("full-access", "auto")).toBe(true);
    expect(isAbove("approval-required", "auto")).toBe(false);
    expect(isAbove("something-new", "full-access")).toBe(true);
  });
});
