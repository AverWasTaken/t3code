import { describe, expect, it } from "vite-plus/test";

import {
  FACE_MOODS,
  FACE_RANGES,
  FACE_STYLES,
  bodyPoints,
  faceGeometry,
  faceStyleOf,
  maxEyeGap,
  normalizeFaceSpec,
  pathFromPoints,
  randomFaceSpec,
  randomFaceStyle,
  rerollFaceSpec,
  specFromName,
} from "./faceSpec";

// Values produced by running the approved preview's own functions (peeps-faces-preview-v2.html).
const PREVIEW = {
  momoMochi: {
    v: 2,
    seed: 1914457354,
    dir: "A",
    hue: 75,
    width: 1.15,
    round: 2.67,
    sit: 0.89,
    drop: 0,
    eyeSize: 8.7,
    eyeGap: 33,
    eyeY: 3.2,
    mouth: "smile",
    blush: 0.38,
    topper: "none",
    speed: 1,
  },
  juniperJelly: {
    v: 2,
    seed: 1979874584,
    dir: "B",
    hue: 67,
    width: 0.99,
    round: 2,
    sit: 0.91,
    drop: 0.33,
    eyeSize: 7.2,
    eyeGap: 25,
    eyeY: 8,
    mouth: "smile",
    blush: 0.89,
    topper: "none",
    speed: 1,
  },
  sprigCritter: {
    v: 2,
    seed: 2977828139,
    dir: "C",
    hue: 177,
    width: 1.02,
    round: 2.1,
    sit: 0.88,
    drop: 0,
    eyeSize: 7.1,
    eyeGap: 27,
    eyeY: 4,
    mouth: "cat",
    blush: 0.74,
    topper: "ears",
    speed: 1,
  },
  juniperMochiVariant2: {
    v: 2,
    seed: 2067985440,
    dir: "A",
    hue: 220,
    width: 1.09,
    round: 2.37,
    sit: 0.89,
    drop: 0,
    eyeSize: 9.7,
    eyeGap: 35,
    eyeY: 5.2,
    mouth: "smile",
    blush: 0.41,
    topper: "none",
    speed: 1,
  },
} as const;

const JUNIPER_JELLY_BODY =
  "M50.00 18.61C51.12 18.61 52.24 18.77 53.36 19.07C54.48 19.37 55.61 19.84 56.74 20.43C57.87 21.02 59.02 21.76 60.15 22.62C61.29 23.48 62.44 24.48 63.58 25.56C64.71 26.65 65.85 27.86 66.95 29.13C68.06 30.41 69.16 31.79 70.20 33.20C71.23 34.61 72.25 36.10 73.19 37.60C74.12 39.10 75.01 40.66 75.80 42.20C76.59 43.74 77.32 45.30 77.93 46.84C78.54 48.38 79.07 49.92 79.48 51.41C79.89 52.91 80.19 54.39 80.40 55.82C80.60 57.25 80.68 58.63 80.69 60.00C80.70 61.37 80.60 62.72 80.43 64.07C80.25 65.41 79.99 66.75 79.64 68.06C79.30 69.37 78.86 70.67 78.35 71.92C77.84 73.18 77.25 74.40 76.58 75.58C75.91 76.75 75.16 77.89 74.35 78.97C73.54 80.04 72.65 81.07 71.70 82.03C70.76 82.99 69.74 83.89 68.68 84.72C67.62 85.54 66.50 86.38 65.35 86.98C64.19 87.59 62.98 88.06 61.74 88.34C60.51 88.61 59.23 88.55 57.94 88.62C56.65 88.70 55.33 88.76 54.01 88.80C52.68 88.84 51.34 88.86 50.00 88.86C48.66 88.86 47.32 88.84 45.99 88.80C44.67 88.76 43.35 88.70 42.06 88.62C40.77 88.55 39.49 88.61 38.26 88.34C37.02 88.06 35.81 87.59 34.65 86.98C33.50 86.38 32.38 85.54 31.32 84.72C30.26 83.89 29.24 82.99 28.30 82.03C27.35 81.07 26.46 80.04 25.65 78.97C24.84 77.89 24.09 76.75 23.42 75.58C22.75 74.40 22.16 73.18 21.65 71.92C21.14 70.67 20.70 69.37 20.36 68.06C20.01 66.75 19.75 65.41 19.57 64.07C19.40 62.72 19.30 61.37 19.31 60.00C19.32 58.63 19.40 57.25 19.60 55.82C19.81 54.39 20.11 52.91 20.52 51.41C20.93 49.92 21.46 48.38 22.07 46.84C22.68 45.30 23.41 43.74 24.20 42.20C24.99 40.66 25.88 39.10 26.81 37.60C27.75 36.10 28.77 34.61 29.80 33.20C30.84 31.79 31.94 30.41 33.05 29.13C34.15 27.86 35.29 26.65 36.42 25.56C37.56 24.48 38.71 23.48 39.85 22.62C40.98 21.76 42.13 21.02 43.26 20.43C44.39 19.84 45.52 19.37 46.64 19.07C47.76 18.77 48.88 18.61 50.00 18.61Z";

describe("specFromName", () => {
  it("gives the preview's face for the same name and style", () => {
    expect(specFromName("Momo", "mochi")).toEqual(PREVIEW.momoMochi);
    expect(specFromName("Juniper", "jelly")).toEqual(PREVIEW.juniperJelly);
    expect(specFromName("  sprig ", "critter")).toEqual(PREVIEW.sprigCritter);
    expect(specFromName("Juniper", "mochi", 2)).toEqual(PREVIEW.juniperMochiVariant2);
  });

  it("is stable and differs per style", () => {
    expect(specFromName("Ada", "jelly")).toEqual(specFromName("Ada", "jelly"));
    expect(specFromName("Ada", "jelly").seed).not.toBe(specFromName("Ada", "mochi").seed);
  });
});

describe("body path", () => {
  it("matches the preview for one spec, so the draw order cannot drift", () => {
    expect(pathFromPoints(bodyPoints(PREVIEW.juniperJelly))).toBe(JUNIPER_JELLY_BODY);
  });

  it("keeps 48 rays for every face so any two can morph", () => {
    for (const style of FACE_STYLES)
      expect(bodyPoints(specFromName("Kai", style))).toHaveLength(96);
  });
});

describe("randomFaceSpec", () => {
  it("is stable for the same seed text", () => {
    expect(randomFaceSpec("bot_01HZX")).toEqual(randomFaceSpec("bot_01HZX"));
  });

  it("uses the drawn style and the preview's face for it", () => {
    const style = randomFaceStyle("bot_42");
    expect(randomFaceSpec("bot_42")).toEqual(specFromName("bot_42", style));
  });

  it("spreads across all three styles", () => {
    const counts = { mochi: 0, jelly: 0, critter: 0 };
    for (let i = 0; i < 600; i++) counts[faceStyleOf(randomFaceSpec(`bot-${i}`))]++;
    for (const style of FACE_STYLES) expect(counts[style]).toBeGreaterThan(140);
  });
});

describe("rerollFaceSpec", () => {
  it("keeps the style and changes the face", () => {
    const spec = PREVIEW.sprigCritter;
    const next = rerollFaceSpec(spec, 1);
    expect(next.dir).toBe("C");
    expect(next.seed).not.toBe(spec.seed);
    expect(rerollFaceSpec(spec, 1)).toEqual(next);
  });
});

describe("normalizeFaceSpec", () => {
  it.each([
    null,
    undefined,
    3,
    "spec",
    [],
    {},
    { dir: "A" },
    { seed: 1, dir: "Z" },
    { v: 1, seed: 1, dir: "A" },
  ])("rejects %j", (input) => {
    expect(normalizeFaceSpec(input)).toBeNull();
  });

  it("keeps a valid spec as is", () => {
    expect(normalizeFaceSpec(PREVIEW.juniperJelly)).toEqual(PREVIEW.juniperJelly);
  });

  it("clamps out-of-range numbers and wraps the hue", () => {
    const spec = normalizeFaceSpec({
      ...PREVIEW.momoMochi,
      width: 9,
      round: 0,
      sit: -1,
      eyeSize: 50,
      eyeY: -40,
      blush: 3,
      speed: 0,
      hue: -30,
      drop: Number.NaN,
    });
    expect(spec).toMatchObject({
      width: FACE_RANGES.width.max,
      round: FACE_RANGES.round.min,
      sit: FACE_RANGES.sit.min,
      eyeSize: FACE_RANGES.eyeSize.max,
      eyeY: FACE_RANGES.eyeY.min,
      blush: FACE_RANGES.blush.max,
      speed: FACE_RANGES.speed.min,
      hue: 330,
      drop: 0,
    });
  });

  it("fills missing fields from the seed and drops unknown enum values", () => {
    const spec = normalizeFaceSpec({ seed: PREVIEW.sprigCritter.seed, dir: "C", mouth: "fangs" });
    expect(spec).toEqual(PREVIEW.sprigCritter);
  });

  it("pulls the eyes inside a narrow body", () => {
    const spec = normalizeFaceSpec({
      ...PREVIEW.juniperJelly,
      width: 0.85,
      eyeSize: 11,
      eyeGap: 40,
    });
    expect(spec).not.toBeNull();
    if (!spec) return;
    expect(spec.eyeGap).toBe(maxEyeGap(spec));
    expect(spec.eyeGap).toBeLessThan(40);
  });
});

describe("faceGeometry", () => {
  it("draws every mood at every level of detail", () => {
    for (const style of FACE_STYLES) {
      for (const mood of FACE_MOODS) {
        for (const lod of [0, 1, 2] as const) {
          const geometry = faceGeometry(specFromName("Wren", style), mood, lod);
          expect(geometry.features.filter((f) => f.kind === "eye")).toHaveLength(2);
          expect(geometry.viewBox).toBe(lod < 2 ? "13 17 74 74" : "0 0 100 100");
        }
      }
    }
  });

  it("keeps the hue but drops colour strength when offline", () => {
    const spec = PREVIEW.momoMochi;
    expect(faceGeometry(spec, "offline", 2).body.fill).toBe("oklch(0.8 0.035 75)");
    expect(faceGeometry(spec, "idle", 2).body.fill).toBe("oklch(0.84 0.1 75)");
  });

  it("shows a status dot only when the bot needs you or is stuck", () => {
    const dots = FACE_MOODS.map((mood) => [
      mood,
      faceGeometry(PREVIEW.momoMochi, mood, 1).pose.dot,
    ]);
    expect(Object.fromEntries(dots)).toEqual({
      idle: null,
      thinking: null,
      working: null,
      needsYou: "warning",
      done: null,
      stuck: "destructive",
      offline: null,
    });
  });

  it("hides the resting mouth for a moods-only face but still shows mood mouths", () => {
    const spec = { ...PREVIEW.momoMochi, mouth: "none" as const };
    expect(faceGeometry(spec, "idle", 2).features.some((f) => f.kind === "mouth")).toBe(false);
    expect(faceGeometry(spec, "done", 2).features.some((f) => f.kind === "mouth")).toBe(true);
  });
});
