import { describe, expect, it } from "vite-plus/test";

import {
  cueDelay,
  faceCues,
  FaceMotion,
  moodChangeActions,
  MotionBudget,
  type FaceFrame,
} from "./faceMotion";
import {
  FACE_MOODS,
  faceGeometry,
  rng,
  specFromName,
  type FaceLod,
  type FaceMood,
} from "./faceSpec";

const SPEC = specFromName("Wren", "critter");
const FRAME_MS = 16;

const input = (mood: FaceMood, lod: FaceLod = 2) => {
  const geometry = faceGeometry(SPEC, mood, lod);
  return { mood, lod, pose: geometry.pose, dots: geometry.thinkDots };
};

/** Drives a face the way the shared clock does: frames only while active, else jump to the next cue. */
function run(motion: FaceMotion, from: number, until: number, active: boolean) {
  const frames: Array<{ t: number; frame: FaceFrame }> = [];
  const cues: Array<{ t: number; cue: string }> = [];
  let t = from;
  let running = active;
  // A tween still running at `until` plays out, so every run ends at rest.
  while (t < until || running) {
    if (running) {
      t += FRAME_MS;
      const frame = motion.frame(t);
      frames.push({ t, frame });
      running = frame.active;
      continue;
    }
    const at = motion.nextAt();
    if (at === null || at > until) break;
    t = at;
    const started = motion.fire(t);
    for (const cue of started) cues.push({ t, cue });
    running = started.length > 0;
  }
  return { frames, cues };
}

function startedFace(mood: FaceMood, lod: FaceLod = 2, motion = true, seed = 7) {
  const face = new FaceMotion(seed);
  face.setPose(input(mood, lod), 0, motion);
  return face;
}

describe("face cues", () => {
  it("draws the same delays from the same seed", () => {
    const a = rng(42);
    const b = rng(42);
    const delays = (r: () => number) =>
      Array.from({ length: 5 }, () => cueDelay("blink", "idle", 2, r));
    expect(delays(a)).toEqual(delays(b));
  });

  it("keeps each cue inside its interval", () => {
    const r = rng(9);
    for (let i = 0; i < 200; i++) {
      const blink = cueDelay("blink", "idle", 2, r);
      expect(blink).toBeGreaterThanOrEqual(2800);
      expect(blink).toBeLessThanOrEqual(6800);
      const hop = cueDelay("hop", "needsYou", 2, r);
      expect(hop).toBeGreaterThanOrEqual(2250);
      expect(hop).toBeLessThanOrEqual(2550);
      const smallHop = cueDelay("hop", "needsYou", 1, r);
      expect(smallHop).toBeGreaterThanOrEqual(4500);
      expect(smallHop).toBeLessThanOrEqual(5500);
    }
  });

  it("reads every 4-6 s when big and every 6-8 s at sidebar size", () => {
    const r = rng(3);
    for (let i = 0; i < 200; i++) {
      const big = cueDelay("scan", "working", 2, r);
      expect(big).toBeGreaterThanOrEqual(4000);
      expect(big).toBeLessThanOrEqual(6000);
      const small = cueDelay("scan", "working", 1, r);
      expect(small).toBeGreaterThanOrEqual(6000);
      expect(small).toBeLessThanOrEqual(8000);
      const glance = cueDelay("glance", "idle", 2, r);
      expect(glance).toBeGreaterThanOrEqual(4000);
      expect(glance).toBeLessThanOrEqual(8000);
    }
  });

  it("plans nothing for reduced motion, offline or done", () => {
    for (const mood of FACE_MOODS) expect(faceCues(mood, 2, false)).toEqual([]);
    expect(faceCues("offline", 2, true)).toEqual([]);
    expect(faceCues("done", 2, true)).toEqual([]);
    expect(faceCues("idle", 2, true)).toEqual(["blink", "glance"]);
  });

  it("never glances at 44 px and under", () => {
    expect(faceCues("idle", 1, true)).toEqual(["blink"]);
    expect(faceCues("idle", 0, true)).toEqual(["blink"]);
    const { cues } = run(startedFace("idle", 1), 0, 60_000, false);
    expect(cues.some((c) => c.cue === "glance")).toBe(false);
  });

  it("morphs on a mood change and hops or shakes only into done and stuck", () => {
    expect(moodChangeActions(null, "done", true)).toEqual([]);
    expect(moodChangeActions("idle", "idle", true)).toEqual([]);
    expect(moodChangeActions("idle", "done", false)).toEqual([]);
    expect(moodChangeActions("idle", "working", true)).toEqual(["morph"]);
    expect(moodChangeActions("working", "done", true)).toEqual(["morph", "hop"]);
    expect(moodChangeActions("working", "stuck", true)).toEqual(["morph", "shake"]);
  });
});

describe("FaceMotion", () => {
  it("rests between cues: an idle face paints a small share of the time", () => {
    const face = startedFace("idle");
    const { frames, cues } = run(face, 0, 60_000, false);

    const blinks = cues.filter((c) => c.cue === "blink").map((c) => c.t);
    expect(blinks.length).toBeGreaterThan(6);
    expect(cues.some((c) => c.cue === "glance")).toBe(true);
    // 60 s at 60 fps is 3750 frames; event-driven motion uses a fraction of that.
    expect(frames.length).toBeLessThan(3750 * 0.3);
    expect(frames.at(-1)?.frame.active).toBe(false);
  });

  it("never starts a frame or cue with reduced motion", () => {
    const face = startedFace("needsYou", 2, false);
    expect(face.nextAt()).toBeNull();
    expect(face.fire(10_000)).toEqual([]);
    expect(face.frame(10_000)).toMatchObject({ active: false, lid: 1, eyeScale: 1.1 });
    expect(face.setPose(input("done"), 10_000, false)).toEqual([]);
    expect(face.frame(10_016)).toMatchObject({ active: false, body: { ty: 0 } });
  });

  it("keeps an offline face completely still", () => {
    const face = startedFace("offline");
    expect(face.nextAt()).toBeNull();
    expect(run(face, 0, 60_000, false).frames).toEqual([]);
  });

  it("hops once on entering done, then goes quiet", () => {
    const face = startedFace("working");
    expect(face.setPose(input("done"), 1000, true)).toEqual(["morph", "hop"]);
    const { frames, cues } = run(face, 1000, 20_000, true);

    const airborne = frames.map((f) => f.frame.body.ty < -5);
    const takeoffs = airborne.filter((up, i) => up && !airborne[i - 1]).length;
    expect(takeoffs).toBe(1);
    expect(cues).toEqual([]);
    expect(face.nextAt()).toBeNull();
    expect(frames.at(-1)?.frame).toMatchObject({ active: false, body: { ty: 0 }, gaze: [0, -0.2] });
  });

  it("shakes once on entering stuck and keeps only blinks after", () => {
    const face = startedFace("idle");
    expect(face.setPose(input("stuck"), 0, true)).toEqual(["morph", "shake"]);
    const { frames, cues } = run(face, 0, 20_000, true);

    const leftSwings = frames.filter((f) => f.frame.body.tx < -2).length;
    expect(leftSwings).toBeGreaterThan(0);
    const firstSwing = frames.findIndex((f) => f.frame.body.tx < -2);
    expect(frames.slice(firstSwing + 40).every((f) => f.frame.body.tx === 0)).toBe(true);
    expect(new Set(cues.map((c) => c.cue))).toEqual(new Set(["blink"]));
  });

  it("starts a mid-morph change from the current blend", () => {
    const face = startedFace("idle");
    face.setPose(input("needsYou"), 0, true);
    const mid = face.frame(100).eyeScale;
    expect(mid).toBeGreaterThan(1);
    expect(mid).toBeLessThan(1.1);

    face.setPose(input("idle"), 100, true);
    expect(face.frame(100).eyeScale).toBeCloseTo(mid, 6);
    const end = run(face, 100, 2000, true).frames.at(-1)?.frame;
    expect(end?.eyeScale).toBe(1);
  });

  it("fades think dots in on entering thinking", () => {
    const face = startedFace("idle");
    face.setPose(input("thinking"), 0, true);
    expect(face.frame(0).dots).toBe(0);
    expect(face.frame(200).dots).toBeGreaterThan(0.5);
    expect(face.frame(500).dots).toBe(1);
  });

  it("snaps to rest when motion turns off mid-tween", () => {
    const face = startedFace("working");
    face.setPose(input("done"), 0, true);
    face.frame(200);
    face.setMotion(false, 216);
    expect(face.frame(232)).toMatchObject({ active: false, body: { ty: 0 }, gaze: [0, -0.2] });
    expect(face.nextAt()).toBeNull();
  });
});

describe("MotionBudget", () => {
  it("lets at most two faces tween at once", () => {
    const budget = new MotionBudget();
    expect(budget.canStart(0, 0)).toBe(true);
    budget.burstStarted(0);
    expect(budget.canStart(0, 1)).toBe(true);
    expect(budget.canStart(0, 2)).toBe(false);
  });

  it("lets cues join a burst only as it starts", () => {
    const budget = new MotionBudget();
    budget.burstStarted(1000);
    expect(budget.canStart(1200, 1)).toBe(true);
    expect(budget.canStart(1400, 1)).toBe(false);
  });

  it("keeps the page still four times as long as the last burst", () => {
    const budget = new MotionBudget();
    budget.burstStarted(0);
    budget.burstEnded(1000);
    expect(budget.canStart(4900, 0)).toBe(false);
    expect(budget.canStart(5000, 0)).toBe(true);
    // A bot that needs you may hop in the quiet window, but never past the cap.
    expect(budget.canStart(4900, 0, true)).toBe(true);
    expect(budget.canStart(4900, 2, true)).toBe(false);
  });

  it("skips and reschedules a cue the budget refuses", () => {
    const face = startedFace("idle");
    const due = face.nextAt() ?? 0;
    expect(face.fire(due, false)).toEqual([]);
    expect(face.frame(due + 16).active).toBe(false);
    expect(face.nextAt()).toBeGreaterThan(due);
  });

  it("holds a page of faces under a fifth of frames", () => {
    const budget = new MotionBudget();
    const faces = [
      ...Array.from({ length: 3 }, (_, i) => startedFace("working", 2, true, i + 1)),
      ...Array.from({ length: 3 }, (_, i) => startedFace("working", 1, true, i + 11)),
      ...Array.from({ length: 8 }, (_, i) => startedFace("idle", 1, true, i + 21)),
    ];
    const running = new Set<FaceMotion>();
    let frames = 0;
    for (let t = 0; t < 60_000; t += FRAME_MS) {
      for (const face of faces) {
        const at = face.nextAt();
        if (at === null || at > t) continue;
        const allowed = budget.canStart(t, running.size) || running.has(face);
        if (face.fire(t, allowed).length > 0) {
          if (running.size === 0) budget.burstStarted(t);
          running.add(face);
        }
      }
      if (running.size === 0) continue;
      frames++;
      for (const face of running) if (!face.frame(t + FRAME_MS).active) running.delete(face);
      if (running.size === 0) budget.burstEnded(t + FRAME_MS);
    }
    expect(frames / (60_000 / FRAME_MS)).toBeLessThan(0.2);
  });
});
