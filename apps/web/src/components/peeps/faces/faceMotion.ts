// Event-driven face motion. Nothing here loops: each cue starts one short tween, and a face
// paints only while a tween or a gaze spring is still moving (AGENTS.md: no continuous repaint).
import { rng, type FaceLod, type FaceMood, type FacePose } from "./faceSpec";

const MORPH_MS = 420;
const BLINK_MS = 300;
const DOUBLE_BLINK_GAP_MS = 380;
const DOUBLE_BLINK_CHANCE = 0.15;
const SCAN_MS = 1200;

export type FaceCue = "blink" | "glance" | "drift" | "scan" | "hop";
export type FaceAction = "morph" | "hop" | "shake";
type BodyMove = "hop" | "shake" | "bounce";
type Range = readonly [min: number, max: number];

const BLINK: Range = [2800, 6800];
const CUES: Record<FaceMood, Partial<Record<FaceCue, Range>>> = {
  idle: { blink: BLINK, glance: [4000, 8000] },
  thinking: { blink: BLINK, drift: [2600, 5000] },
  working: { blink: BLINK, scan: [4000, 6000] },
  needsYou: { blink: [4200, 8200], hop: [2250, 2550] },
  done: {},
  stuck: { blink: BLINK },
  offline: {},
};
// Sidebar-size faces read and hop less often, so a column of busy or waiting bots stays calm.
const SMALL_SCAN: Range = [6000, 8000];
const SMALL_HOP: Range = [4500, 5500];

/**
 * Recurring cues for a mood. None when motion is off (reduced motion, still, hidden).
 * Faces at 44 px and under never glance: at that size it reads as jitter.
 */
export function faceCues(mood: FaceMood, lod: FaceLod, motion: boolean): FaceCue[] {
  if (!motion) return [];
  const cues = Object.keys(CUES[mood]) as FaceCue[];
  return lod < 2 ? cues.filter((cue) => cue !== "glance") : cues;
}

/** Milliseconds until the next cue of this kind, drawn from the face's own seeded stream. */
export function cueDelay(cue: FaceCue, mood: FaceMood, lod: FaceLod, rand: () => number): number {
  const range =
    lod < 2 && cue === "scan" ? SMALL_SCAN : lod < 2 && cue === "hop" ? SMALL_HOP : CUES[mood][cue];
  if (!range) return Infinity;
  return Math.round(range[0] + rand() * (range[1] - range[0]));
}

/** One-shot work for a mood change. The first mood a face shows never animates. */
export function moodChangeActions(
  from: FaceMood | null,
  to: FaceMood,
  motion: boolean,
): FaceAction[] {
  if (from === null || from === to || !motion) return [];
  if (to === "done") return ["morph", "hop"];
  if (to === "stuck") return ["morph", "shake"];
  return ["morph"];
}

interface BodyKey {
  at: number;
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rot: number;
}
export type BodyTransform = Omit<BodyKey, "at">;
const REST_BODY: BodyTransform = { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 };
const key = (at: number, b: Partial<BodyTransform>): BodyKey => ({ at, ...REST_BODY, ...b });

const BODY_MOVES: Record<BodyMove, { ms: number; keys: BodyKey[] }> = {
  hop: {
    ms: 700,
    keys: [
      key(0, {}),
      key(0.18, { sx: 1.08, sy: 0.9 }),
      key(0.46, { ty: -11, sx: 0.95, sy: 1.06 }),
      key(0.74, { sx: 1.05, sy: 0.95 }),
      key(1, {}),
    ],
  },
  bounce: {
    ms: 900,
    keys: [
      key(0, {}),
      key(0.24, { sx: 1.05, sy: 0.94 }),
      key(0.48, { ty: -5, sx: 0.97, sy: 1.04 }),
      key(0.76, { sx: 1.03, sy: 0.97 }),
      key(1, {}),
    ],
  },
  shake: {
    ms: 500,
    keys: [
      key(0, {}),
      key(0.25, { tx: -2.5, rot: -2 }),
      key(0.55, { tx: 2, rot: 1.5 }),
      key(0.8, { tx: -1 }),
      key(1, {}),
    ],
  },
};

const smooth = (t: number) => t * t * (3 - 2 * t);
const easeOutQuint = (t: number) => 1 - Math.pow(1 - t, 5);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function bodyAt(move: BodyMove, p: number): BodyTransform {
  const { keys } = BODY_MOVES[move];
  let i = 1;
  while (i < keys.length - 1 && (keys[i]?.at ?? 1) < p) i++;
  const a = keys[i - 1] ?? keys[0]!;
  const b = keys[i] ?? a;
  const t = smooth(Math.min(1, Math.max(0, (p - a.at) / (b.at - a.at || 1))));
  return {
    tx: lerp(a.tx, b.tx, t),
    ty: lerp(a.ty, b.ty, t),
    sx: lerp(a.sx, b.sx, t),
    sy: lerp(a.sy, b.sy, t),
    rot: lerp(a.rot, b.rot, t),
  };
}

/** Lid openness for a blink at progress p: quick close, short hold, slower open. */
function blinkLid(p: number): number {
  if (p < 0.3) return 1 - (p / 0.3) * 0.94;
  if (p < 0.42) return 0.06;
  return 0.06 + 0.94 * (1 - Math.pow(1 - (p - 0.42) / 0.58, 2));
}

/** Eye x during a reading pass: drift to the line start, read across, snap back. */
function scanX(p: number): number {
  if (p < 0.15) return -0.6 * smooth(p / 0.15);
  if (p < 0.85) return -0.6 + 1.2 * ((p - 0.15) / 0.7);
  return 0.6 * (1 - easeOutQuint((p - 0.85) / 0.15));
}

export interface FacePoseInput {
  mood: FaceMood;
  lod: FaceLod;
  pose: FacePose;
  /** Think dots are drawn for this pose (big faces only). */
  dots: boolean;
}

export interface FaceFrame {
  gaze: readonly [number, number];
  /** 1 open, near 0 shut. Applies only to blinkable eyes. */
  lid: number;
  eyeScale: number;
  squash: readonly [number, number];
  body: BodyTransform;
  dots: number;
  /** False once everything has settled; the clock stops asking for frames. */
  active: boolean;
}

interface Blend {
  eyeScale: number;
  sx: number;
  sy: number;
  dots: number;
}

const SETTLE: Record<FaceLod, number> = { 0: 0.02, 1: 0.01, 2: 0.004 };

/**
 * One face's motion state, free of DOM and clocks so it can be stepped in tests.
 * `now` is any monotonic millisecond clock.
 */
export class FaceMotion {
  private readonly rand: () => number;
  private input: FacePoseInput | null = null;
  motion = false;
  private gx = 0;
  private gy = 0;
  private vx = 0;
  private vy = 0;
  private look: readonly [number, number] = [0, 0];
  private last = 0;
  private scanAt: number | null = null;
  private blinkAt: number | null = null;
  private queuedBlink: number | null = null;
  private move: { kind: BodyMove; at: number } | null = null;
  private morph: { at: number; from: Blend } | null = null;
  private readonly next = new Map<FaceCue, number>();

  constructor(seed: number) {
    this.rand = rng(seed);
  }

  /** New mood, size or face. Returns the one-shot actions it started. */
  get mood(): FaceMood | null {
    return this.input?.mood ?? null;
  }

  setPose(input: FacePoseInput, now: number, motion: boolean): FaceAction[] {
    const prev = this.input;
    if (
      prev &&
      prev.mood === input.mood &&
      prev.lod === input.lod &&
      prev.pose === input.pose &&
      prev.dots === input.dots &&
      this.motion === motion
    ) {
      return [];
    }
    const actions =
      prev && prev.lod === input.lod ? moodChangeActions(prev.mood, input.mood, motion) : [];
    const from = prev ? this.blend(now) : null;
    this.input = input;
    this.motion = motion;
    this.look = this.restGaze();
    this.scanAt = null;
    if (actions.length === 0) {
      this.settle();
    } else {
      this.wakeAt(now);
      this.morph = from ? { at: now, from } : null;
      if (actions.includes("hop")) this.move = { kind: "hop", at: now };
      if (actions.includes("shake")) this.move = { kind: "shake", at: now };
    }
    this.schedule(now);
    return actions;
  }

  /** Motion turned on or off (reduced motion, off screen, tab hidden). Off snaps to rest. */
  setMotion(motion: boolean, now: number) {
    if (motion === this.motion) return;
    this.motion = motion;
    if (!motion) this.settle();
    this.schedule(now);
  }

  /** When the next cue is due, or null when the face has nothing planned. */
  nextAt(): number | null {
    let at = this.queuedBlink ?? Infinity;
    for (const value of this.next.values()) at = Math.min(at, value);
    return at === Infinity ? null : at;
  }

  /**
   * Starts every cue that is due. Returns the cues it started. With `allowed` false (the page
   * is at its motion budget) the due cues are skipped and rescheduled instead.
   */
  fire(now: number, allowed = true): FaceCue[] {
    const input = this.input;
    if (!input || !this.motion) return [];
    if (!allowed) {
      if (this.queuedBlink !== null && this.queuedBlink <= now) this.queuedBlink = null;
      for (const [cue, at] of this.next) {
        if (at <= now) this.next.set(cue, now + cueDelay(cue, input.mood, input.lod, this.rand));
      }
      return [];
    }
    const started: FaceCue[] = [];
    if (this.queuedBlink !== null && this.queuedBlink <= now) {
      this.queuedBlink = null;
      if (this.blinkAt === null) {
        this.wakeAt(now);
        this.blinkAt = now;
        started.push("blink");
      }
    }
    for (const [cue, at] of this.next) {
      if (at > now) continue;
      this.next.set(cue, now + cueDelay(cue, input.mood, input.lod, this.rand));
      this.wakeAt(now);
      started.push(cue);
      switch (cue) {
        case "blink":
          this.blinkAt = now;
          if (this.rand() < DOUBLE_BLINK_CHANCE) this.queuedBlink = now + DOUBLE_BLINK_GAP_MS;
          break;
        case "glance": {
          if (this.rand() < 0.4) {
            this.look = [0, 0];
          } else {
            const angle = this.rand() * Math.PI * 2;
            const reach = 0.4 + this.rand() * 0.5;
            this.look = [Math.cos(angle) * reach, Math.sin(angle) * reach * 0.6];
          }
          break;
        }
        case "drift": {
          const [x, y] = input.pose.gaze;
          this.look = [x + (this.rand() - 0.5) * 0.36, y + (this.rand() - 0.5) * 0.16];
          break;
        }
        case "scan":
          this.scanAt = now;
          break;
        case "hop":
          this.move = { kind: "bounce", at: now };
          break;
      }
    }
    return started;
  }

  /** Advances to `now` and returns what to draw. */
  frame(now: number): FaceFrame {
    const input = this.input;
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (!input) {
      return {
        gaze: [0, 0],
        lid: 1,
        eyeScale: 1,
        squash: [1, 1],
        body: REST_BODY,
        dots: 0,
        active: false,
      };
    }

    let target = this.look;
    let response = input.mood === "thinking" ? 0.5 : 0.22;
    if (this.scanAt !== null) {
      const p = (now - this.scanAt) / SCAN_MS;
      if (p >= 1) this.scanAt = null;
      else {
        target = [scanX(p), input.pose.gaze[1]];
        response = 0.12;
      }
    }
    const [tx, ty] = target;
    const w = (2 * Math.PI) / response;
    const e = Math.exp(-w * dt);
    const dX = this.gx - tx;
    const cX = this.vx + w * dX;
    this.gx = tx + (dX + cX * dt) * e;
    this.vx = (this.vx - w * cX * dt) * e;
    const dY = this.gy - ty;
    const cY = this.vy + w * dY;
    this.gy = ty + (dY + cY * dt) * e;
    this.vy = (this.vy - w * cY * dt) * e;
    const tol = SETTLE[input.lod];
    const moving =
      Math.abs(this.gx - tx) + Math.abs(this.gy - ty) + Math.abs(this.vx) + Math.abs(this.vy) > tol;
    if (!moving) {
      this.gx = tx;
      this.gy = ty;
      this.vx = 0;
      this.vy = 0;
    }

    let lid = 1;
    if (this.blinkAt !== null) {
      const p = (now - this.blinkAt) / BLINK_MS;
      if (p >= 1) this.blinkAt = null;
      else lid = blinkLid(Math.max(0, p));
    }

    let body = REST_BODY;
    if (this.move) {
      const p = (now - this.move.at) / BODY_MOVES[this.move.kind].ms;
      if (p >= 1) this.move = null;
      else body = bodyAt(this.move.kind, Math.max(0, p));
    }

    const blend = this.blend(now);
    if (this.morph && now - this.morph.at >= MORPH_MS) this.morph = null;

    return {
      gaze: [this.gx, this.gy],
      lid,
      eyeScale: blend.eyeScale,
      squash: [blend.sx, blend.sy],
      body,
      dots: blend.dots,
      active:
        moving ||
        this.scanAt !== null ||
        this.blinkAt !== null ||
        this.move !== null ||
        this.morph !== null,
    };
  }

  private restGaze(): readonly [number, number] {
    return this.input?.pose.gaze ?? [0, 0];
  }

  private restBlend(): Blend {
    const pose = this.input?.pose;
    return {
      eyeScale: pose?.eyeScale ?? 1,
      sx: pose?.squash[0] ?? 1,
      sy: pose?.squash[1] ?? 1,
      dots: this.input?.dots ? 1 : 0,
    };
  }

  private blend(now: number): Blend {
    const rest = this.restBlend();
    const morph = this.morph;
    if (!morph) return rest;
    const k = easeOutQuint(Math.min(1, Math.max(0, (now - morph.at) / MORPH_MS)));
    return {
      eyeScale: lerp(morph.from.eyeScale, rest.eyeScale, k),
      sx: lerp(morph.from.sx, rest.sx, k),
      sy: lerp(morph.from.sy, rest.sy, k),
      dots: lerp(morph.from.dots, rest.dots, k),
    };
  }

  /** Restarts spring timing when a face wakes from rest, so the first step is not a jump. */
  private wakeAt(now: number) {
    if (this.blinkAt === null && this.move === null && this.morph === null && this.scanAt === null)
      this.last = now;
  }

  private settle() {
    const [x, y] = this.restGaze();
    this.look = [x, y];
    this.gx = x;
    this.gy = y;
    this.vx = 0;
    this.vy = 0;
    this.scanAt = null;
    this.blinkAt = null;
    this.queuedBlink = null;
    this.move = null;
    this.morph = null;
  }

  private schedule(now: number) {
    this.next.clear();
    this.queuedBlink = null;
    const input = this.input;
    if (!input) return;
    for (const cue of faceCues(input.mood, input.lod, this.motion)) {
      if (cue === "blink" && input.pose.eyes !== "open" && input.pose.eyes !== "worried") continue;
      this.next.set(cue, now + cueDelay(cue, input.mood, input.lod, this.rand));
    }
  }
}

const MOTION_CAP = 2;
const QUIET_RATIO = 4;
const JOIN_MS = 250;

/**
 * Page-wide motion budget for cues. At most MOTION_CAP faces tween at once, cues landing
 * together share one burst, and after a burst the page stays still for QUIET_RATIO times as
 * long, so cue-driven frames stay under 1 / (1 + QUIET_RATIO) of the time however many faces
 * are on screen. Mood changes bypass it; they are rare and carry meaning.
 */
export class MotionBudget {
  private burstAt: number | null = null;
  private lastBurstMs = 0;
  private quietAt = -Infinity;

  /** `urgent` (a bot that needs you) still respects the cap but not the quiet window. */
  canStart(now: number, running: number, urgent = false): boolean {
    if (running >= MOTION_CAP) return false;
    if (urgent) return true;
    if (this.burstAt !== null) return now - this.burstAt <= JOIN_MS;
    return now - this.quietAt >= this.lastBurstMs * QUIET_RATIO;
  }

  burstStarted(now: number) {
    this.burstAt ??= now;
  }

  burstEnded(now: number) {
    if (this.burstAt === null) return;
    this.lastBurstMs = now - this.burstAt;
    this.quietAt = now;
    this.burstAt = null;
  }
}
