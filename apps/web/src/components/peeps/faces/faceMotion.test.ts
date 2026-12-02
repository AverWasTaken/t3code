import { describe, expect, it } from "vite-plus/test";

import { cueDelay, faceCues, FaceMotion, moodChangeActions, type FaceFrame } from "./faceMotion";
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
  while (t < until) {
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

function startedFace(mood: FaceMood, lod: FaceLod = 2, motion = true) {
  const face = new FaceMotion(7);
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

  it("reads half as often at sidebar size", () => {
    const r = rng(3);
    const big = cueDelay("scan", "working", 2, r);
    const small = cueDelay("scan", "working", 1, r);
    expect(big).toBeGreaterThanOrEqual(2300);
    expect(big).toBeLessThanOrEqual(2700);
    expect(small).toBeGreaterThanOrEqual(4600);
    expect(small).toBeLessThanOrEqual(5400);
  });

  it("plans nothing for reduced motion, offline or done", () => {
    for (const mood of FACE_MOODS) expect(faceCues(mood, false)).toEqual([]);
    expect(faceCues("offline", true)).toEqual([]);
    expect(faceCues("done", true)).toEqual([]);
    expect(faceCues("idle", true)).toEqual(["blink", "glance"]);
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
