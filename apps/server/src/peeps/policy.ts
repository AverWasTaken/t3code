import { RuntimeMode } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const Preset = Schema.Literals(["careful", "normal", "trusted"]);
export type Preset = typeof Preset.Type;

/** What the owner lets a bot do on its own. What they type themselves is never limited. */
export interface Policy {
  readonly preset: Preset | "custom";
  /** The highest mode for turns the owner did not type. */
  readonly mode: RuntimeMode;
  /** Whom it may write to. Stored now, used once bots can write to each other. */
  readonly messages: "ask" | "nobody" | "anyone";
  /** `confirmed`: only schedules the owner trusted may be on. */
  readonly schedules: "any" | "confirmed";
  /** Turns it may have in a day that the owner did not type. Then it is paused. */
  readonly turnsADay: number;
}

export const PRESETS: Record<Preset, Policy> = {
  careful: {
    preset: "careful",
    mode: "approval-required",
    messages: "ask",
    schedules: "any",
    turnsADay: 60,
  },
  normal: { preset: "normal", mode: "auto", messages: "ask", schedules: "any", turnsADay: 150 },
  trusted: {
    preset: "trusted",
    mode: "full-access",
    messages: "ask",
    schedules: "any",
    turnsADay: 250,
  },
};

/** A bot nobody set anything for: Normal's limit, and no highest mode, as before presets existed. */
export const DEFAULT_TURNS_A_DAY = PRESETS.normal.turnsADay;

const MODES: readonly RuntimeMode[] = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

/** Unknown words count as the highest, so a mode a later T3 adds is never taken for a low one. */
const rank = (mode: string) => {
  const at = MODES.indexOf(mode as RuntimeMode);
  return at === -1 ? MODES.length : at;
};
export const isAbove = (mode: string, highest: RuntimeMode) => rank(mode) > rank(highest);

const MAX_TURNS = 5_000;

const same = (a: Policy, b: Policy) =>
  a.mode === b.mode &&
  a.messages === b.messages &&
  a.schedules === b.schedules &&
  a.turnsADay === b.turnsADay;

/** The preset these values are, or "custom". */
const named = (policy: Omit<Policy, "preset">): Policy => {
  const custom: Policy = { preset: "custom", ...policy };
  return Object.values(PRESETS).find((preset) => same(preset, custom)) ?? custom;
};

export const policyText = (policy: Policy): string =>
  [
    `highest-permissions: ${policy.mode}`,
    `messages: ${policy.messages}`,
    `schedules: ${policy.schedules}`,
    `turns-a-day: ${policy.turnsADay}`,
    "",
  ].join("\n");

export type ParsedPolicy =
  | { readonly ok: true; readonly policy: Policy }
  | {
      readonly ok: false;
      readonly line: number;
      readonly problem: "unknown" | "value" | "twice" | "missing";
      readonly name: string;
    };

const CHOICES: Record<string, readonly string[]> = {
  "highest-permissions": MODES,
  messages: ["ask", "nobody", "anyone"],
  schedules: ["any", "confirmed"],
};

/** "Edit as text". Every line has to be known: a typo must not quietly mean the default. */
export function parsePolicy(text: string): ParsedPolicy {
  const values = new Map<string, string>();
  const lines = text.split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf(":");
    const name = (at === -1 ? line : line.slice(0, at)).trim();
    const value = at === -1 ? "" : line.slice(at + 1).trim();
    const bad = (problem: "unknown" | "value" | "twice") =>
      ({ ok: false, line: index + 1, problem, name: name.slice(0, 60) }) as const;
    if (name !== "turns-a-day" && !Object.hasOwn(CHOICES, name)) return bad("unknown");
    if (values.has(name)) return bad("twice");
    const fine =
      name === "turns-a-day"
        ? /^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= MAX_TURNS
        : CHOICES[name]!.includes(value);
    if (!fine) return bad("value");
    values.set(name, value);
  }
  for (const name of [...Object.keys(CHOICES), "turns-a-day"]) {
    if (!values.has(name)) return { ok: false, line: 0, problem: "missing", name };
  }
  return {
    ok: true,
    policy: named({
      mode: values.get("highest-permissions") as RuntimeMode,
      messages: values.get("messages") as Policy["messages"],
      schedules: values.get("schedules") as Policy["schedules"],
      turnsADay: Number(values.get("turns-a-day")),
    }),
  };
}
