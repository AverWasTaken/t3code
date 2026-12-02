// Port of the approved Peeps face design (peeps-faces-preview-v2). Seeds, draw order and number
// formatting match the preview exactly, so the same name gives the same face in both.

export type FaceStyle = "mochi" | "jelly" | "critter";
export type FaceDir = "A" | "B" | "C";
export type FaceMouth = "smile" | "cat" | "none";
export type FaceTopper = "none" | "ears" | "sprout" | "antenna";
export type FaceMood = "idle" | "thinking" | "working" | "needsYou" | "done" | "stuck" | "offline";

export interface FaceSpec {
  v: 2;
  seed: number;
  dir: FaceDir;
  hue: number;
  width: number;
  round: number;
  sit: number;
  drop: number;
  eyeSize: number;
  eyeGap: number;
  eyeY: number;
  mouth: FaceMouth;
  blush: number;
  topper: FaceTopper;
  speed: number;
}

export const FACE_STYLES: readonly FaceStyle[] = ["mochi", "jelly", "critter"];
export const FACE_MOODS: readonly FaceMood[] = [
  "idle",
  "thinking",
  "working",
  "needsYou",
  "done",
  "stuck",
  "offline",
];

const DIR_BY_STYLE = { mochi: "A", jelly: "B", critter: "C" } as const satisfies Record<
  FaceStyle,
  FaceDir
>;
const STYLE_BY_DIR = { A: "mochi", B: "jelly", C: "critter" } as const satisfies Record<
  FaceDir,
  FaceStyle
>;

const faceDirOf = (style: FaceStyle): FaceDir => DIR_BY_STYLE[style];
export const faceStyleOf = (spec: Pick<FaceSpec, "dir">): FaceStyle => STYLE_BY_DIR[spec.dir];

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Strawberry, peach, apricot, lemon, matcha, mint, sky, periwinkle, lilac, bubblegum.
const FACE_HUES = [18, 45, 72, 100, 140, 175, 222, 265, 302, 345] as const;

type FaceShapeFields = Omit<FaceSpec, "v" | "seed" | "dir" | "hue" | "speed">;

const fixed = (value: number, digits: number) => +value.toFixed(digits);

// Each generator's draw order is part of the seed contract: reordering changes every face.
const GENERATORS: Record<FaceDir, (r: () => number) => FaceShapeFields> = {
  A: (r) => ({
    width: fixed(1.08 + r() * 0.08, 2),
    round: fixed(2.3 + r() * 0.4, 2),
    sit: fixed(0.86 + r() * 0.05, 2),
    drop: 0,
    eyeSize: fixed(8.2 + r() * 1.6, 1),
    eyeGap: Math.round(30 + r() * 6),
    eyeY: fixed(3 + r() * 3, 1),
    mouth: r() < 0.75 ? "smile" : "none",
    blush: fixed(0.3 + r() * 0.25, 2),
    topper: "none",
  }),
  B: (r) => ({
    width: fixed(0.94 + r() * 0.08, 2),
    round: 2,
    sit: fixed(0.9 + r() * 0.05, 2),
    drop: fixed(0.22 + r() * 0.12, 2),
    eyeSize: fixed(6.8 + r() * 1.2, 1),
    eyeGap: Math.round(23 + r() * 5),
    eyeY: fixed(6 + r() * 3, 1),
    mouth: "smile",
    blush: fixed(0.65 + r() * 0.3, 2),
    topper: "none",
  }),
  C: (r) => ({
    width: fixed(1.0 + r() * 0.08, 2),
    round: 2.1,
    sit: fixed(0.88 + r() * 0.05, 2),
    drop: 0,
    eyeSize: fixed(7 + r() * 1.6, 1),
    eyeGap: Math.round(26 + r() * 6),
    eyeY: fixed(1 + r() * 3, 1),
    mouth: r() < 0.5 ? "cat" : "smile",
    blush: fixed(0.45 + r() * 0.3, 2),
    topper: (["ears", "sprout", "antenna"] as const)[Math.floor(r() * 3)] ?? "ears",
  }),
};

function generate(seed: number, dir: FaceDir): FaceSpec {
  const r = rng(seed);
  const slot = FACE_HUES[Math.floor(r() * FACE_HUES.length)] ?? FACE_HUES[0];
  const hue = (slot + Math.round((r() - 0.5) * 14) + 360) % 360;
  return { v: 2, seed, dir, hue, ...GENERATORS[dir](r), speed: 1 };
}

const nameSeed = (name: string, dir: FaceDir, variant: number) =>
  hash(dir + ":" + name.trim().toLowerCase() + (variant ? "#" + variant : ""));

export const specFromName = (name: string, style: FaceStyle, variant = 0): FaceSpec =>
  generate(nameSeed(name, faceDirOf(style), variant), faceDirOf(style));

/**
 * Style and face from one seed text (a bot id). The style comes from the first draw of
 * rng(hash("peeps-style:" + text)); the face is then specFromName(text, style), so the
 * face part matches the preview for that style.
 */
export function randomFaceStyle(seedText: string): FaceStyle {
  const r = rng(hash("peeps-style:" + seedText));
  return FACE_STYLES[Math.floor(r() * FACE_STYLES.length)] ?? "mochi";
}

export const randomFaceSpec = (seedText: string): FaceSpec =>
  specFromName(seedText, randomFaceStyle(seedText));

/** Variant `n` of a stored face in the same style, for when the seed text is gone. */
export const rerollFaceSpec = (spec: FaceSpec, n: number): FaceSpec =>
  generate(hash(`${spec.dir}:${spec.seed}#${n}`), spec.dir);

type NumericField =
  | "width"
  | "round"
  | "sit"
  | "drop"
  | "eyeSize"
  | "eyeGap"
  | "eyeY"
  | "blush"
  | "speed";

export const FACE_RANGES = {
  width: { min: 0.85, max: 1.3, step: 0.01 },
  sit: { min: 0.75, max: 1, step: 0.01 },
  round: { min: 2, max: 3, step: 0.05 },
  drop: { min: 0, max: 0.45, step: 0.01 },
  eyeSize: { min: 5, max: 11, step: 0.1 },
  eyeGap: { min: 18, max: 40, step: 1 },
  eyeY: { min: -4, max: 10, step: 0.5 },
  blush: { min: 0, max: 1, step: 0.01 },
  hue: { min: 0, max: 359, step: 1 },
  speed: { min: 0.25, max: 2.5, step: 0.05 },
} as const;

const NUMERIC_FIELDS: readonly NumericField[] = [
  "width",
  "round",
  "sit",
  "drop",
  "eyeSize",
  "eyeGap",
  "eyeY",
  "blush",
  "speed",
];
const MOUTHS: readonly FaceMouth[] = ["smile", "cat", "none"];
const TOPPERS: readonly FaceTopper[] = ["none", "ears", "sprout", "antenna"];
const DIRS: readonly FaceDir[] = ["A", "B", "C"];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const pick = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  options.find((option) => option === value);

// Room the eyes need beside their centre: radius, the 1.1x "needs you" scale and a margin.
const EYE_EDGE_ROOM = 1.2;
const EYE_EDGE_MARGIN = 2;

/** Widest eye spacing that keeps both eyes inside the body outline. */
export function maxEyeGap(spec: FaceSpec): number {
  const pts = bodyPoints(spec);
  const halfWidth = (pts[(RAYS / 4) * 2] ?? CX) - CX;
  return Math.floor(2 * (halfWidth - spec.eyeSize * EYE_EDGE_ROOM - EYE_EDGE_MARGIN));
}

/** Validates a spec from user-editable JSON. Missing fields fall back to the seed's own face. */
export function normalizeFaceSpec(input: unknown): FaceSpec | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  if (raw.v !== undefined && raw.v !== 2) return null;
  const dir = pick(DIRS, raw.dir);
  if (!dir || !finite(raw.seed)) return null;
  const seed = Math.trunc(raw.seed) >>> 0;
  const base = generate(seed, dir);
  const spec: FaceSpec = { ...base };
  for (const key of NUMERIC_FIELDS) {
    const value = raw[key];
    if (finite(value)) spec[key] = clamp(value, FACE_RANGES[key].min, FACE_RANGES[key].max);
  }
  spec.eyeGap = Math.round(spec.eyeGap);
  if (finite(raw.hue)) spec.hue = ((Math.round(raw.hue) % 360) + 360) % 360;
  spec.mouth = pick(MOUTHS, raw.mouth) ?? base.mouth;
  spec.topper = pick(TOPPERS, raw.topper) ?? base.topper;
  spec.eyeGap = clamp(
    spec.eyeGap,
    FACE_RANGES.eyeGap.min,
    Math.max(FACE_RANGES.eyeGap.min, maxEyeGap(spec)),
  );
  return spec;
}

const isLemon = (hue: number) => hue >= 85 && hue <= 115;

export function bodyColor(spec: Pick<FaceSpec, "hue">, faded = false): string {
  if (faded) return `oklch(0.8 0.035 ${spec.hue})`;
  const lemon = isLemon(spec.hue);
  return `oklch(${lemon ? 0.89 : 0.84} ${lemon ? 0.12 : 0.1} ${spec.hue})`;
}

const edgeColor = (spec: Pick<FaceSpec, "hue">) => `oklch(0.6 0.11 ${spec.hue})`;

const FACE_INK = "#2b2230";
const TONGUE = "#f08aa0";
const BLUSH = "oklch(0.74 0.14 12)";

const CX = 50;
const CY = 60;
const R = 31;
const RAYS = 48;

export function bodyPoints(spec: Pick<FaceSpec, "round" | "width" | "sit" | "drop">): Float32Array {
  const out = new Float32Array(RAYS * 2);
  const p = spec.round;
  const norm = p > 2 ? (1 + Math.pow(2, 0.5 - 1 / p)) / 2 : 1;
  const floor = R * spec.sit;
  for (let i = 0; i < RAYS; i++) {
    const phi = -Math.PI / 2 + (i / RAYS) * Math.PI * 2;
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    const se = Math.pow(Math.pow(Math.abs(c), p) + Math.pow(Math.abs(sn), p), -1 / p) / norm;
    let x = c * R * se * spec.width;
    let y = (sn * R * se) / Math.sqrt(spec.width);
    if (spec.drop > 0 && sn < 0) {
      const up = -sn;
      y -= spec.drop * R * Math.pow(up, 2.2);
      x *= 1 - spec.drop * 0.5 * Math.pow(up, 2.5);
    }
    if (y > floor) y = floor + (y - floor) * 0.22;
    out[i * 2] = CX + x;
    out[i * 2 + 1] = CY + y;
  }
  return out;
}

/** Closed Catmull-Rom curve through the profile points, as an SVG path. */
export function pathFromPoints(pts: ArrayLike<number>): string {
  const n = pts.length / 2;
  const f = (v: number) => v.toFixed(2);
  const X = (i: number) => pts[((i + n) % n) * 2] ?? 0;
  const Y = (i: number) => pts[((i + n) % n) * 2 + 1] ?? 0;
  let d = `M${f(X(0))} ${f(Y(0))}`;
  for (let i = 0; i < n; i++) {
    d += `C${f(X(i) + (X(i + 1) - X(i - 1)) / 6)} ${f(Y(i) + (Y(i + 1) - Y(i - 1)) / 6)} ${f(X(i + 1) - (X(i + 2) - X(i)) / 6)} ${f(Y(i + 1) - (Y(i + 2) - Y(i)) / 6)} ${f(X(i + 1))} ${f(Y(i + 1))}`;
  }
  return d + "Z";
}

export type FaceEyes = "open" | "happy" | "closed" | "worried";
export type FaceMouthPose = "rest" | "o" | "open" | "grin" | "flat" | "tiny";

export interface FacePose {
  eyes: FaceEyes;
  mouth: FaceMouthPose;
  /** Resting gaze, x and y in -1..1 (right, down). */
  gaze: readonly [number, number];
  eyeScale: number;
  /** Body squash around its base, [sx, sy]. */
  squash: readonly [number, number];
  /** Offline keeps the hue at low colour strength (C 0.035). */
  faded: boolean;
  dot: "warning" | "destructive" | null;
}

const pose = (p: Partial<FacePose> & Pick<FacePose, "eyes" | "mouth">): FacePose => ({
  gaze: [0, 0],
  eyeScale: 1,
  squash: [1, 1],
  faded: false,
  dot: null,
  ...p,
});

const FACE_POSES: Record<FaceMood, FacePose> = {
  idle: pose({ eyes: "open", mouth: "rest" }),
  thinking: pose({ eyes: "open", mouth: "o", gaze: [0.55, -0.75] }),
  working: pose({ eyes: "open", mouth: "rest", gaze: [0, 0.45] }),
  needsYou: pose({ eyes: "open", mouth: "open", gaze: [0, -0.1], eyeScale: 1.1, dot: "warning" }),
  done: pose({ eyes: "happy", mouth: "grin", gaze: [0, -0.2] }),
  stuck: pose({
    eyes: "worried",
    mouth: "flat",
    gaze: [0, 0.35],
    squash: [1.04, 0.955],
    dot: "destructive",
  }),
  offline: pose({ eyes: "closed", mouth: "tiny", gaze: [0, 0.4], faded: true }),
};

/** 0: 24 px and under, 1: up to 44 px (tight viewBox), 2: larger. */
export type FaceLod = 0 | 1 | 2;
export const faceLod = (size: number): FaceLod => (size <= 24 ? 0 : size <= 44 ? 1 : 2);

interface ShapeStyle {
  fill?: string;
  opacity?: number;
  stroke?: string;
  strokeWidth?: number;
  strokeOpacity?: number;
  transform?: string;
}
export type FaceShape =
  | ({ kind: "path"; d: string } & ShapeStyle)
  | ({ kind: "ellipse"; cx: number; cy: number; rx: number; ry: number } & ShapeStyle)
  | ({ kind: "circle"; cx: number; cy: number; r: number } & ShapeStyle);

export interface FaceGroup {
  transform: string;
  shapes: FaceShape[];
}

export interface FaceFeature {
  kind: "blush" | "eye" | "mouth";
  /** Rest position before gaze; an animation clock re-projects from here. */
  x0: number;
  y0: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  blink: boolean;
  shapes: FaceShape[];
}

export interface FaceGeometry {
  lod: FaceLod;
  viewBox: string;
  shadow: boolean;
  pose: FacePose;
  /** Squash transform for the whole body, around its base. */
  squash: string;
  /** Lowest y of the body, the pivot for squash, hops and shakes. */
  base: number;
  /** Gaze lean of body and features. */
  lean: string;
  body: { d: string; fill: string; stroke: string; strokeWidth: number; strokeOpacity: number };
  back: FaceGroup[];
  front: FaceGroup[];
  highlight: { cx: number; cy: number; rx: number; ry: number; rotate: number; opacity: number };
  sparkle: { cx: number; cy: number; r: number } | null;
  features: FaceFeature[];
  thinkDots: boolean;
  sleepZ: boolean;
}

const n2 = (v: number) => +v.toFixed(2);

/** A body transform pivoting on the base centre; "" when it is the identity. */
export function aroundBase(
  base: number,
  {
    tx = 0,
    ty = 0,
    sx = 1,
    sy = 1,
    rot = 0,
  }: Partial<Record<"tx" | "ty" | "sx" | "sy" | "rot", number>>,
): string {
  if (tx === 0 && ty === 0 && sx === 1 && sy === 1 && rot === 0) return "";
  const move = tx === 0 && ty === 0 ? "" : `translate(${n2(tx)} ${n2(ty)}) `;
  const turn = rot === 0 ? "" : ` rotate(${n2(rot)})`;
  return `${move}translate(${CX} ${base})${turn} scale(${+sx.toFixed(4)} ${+sy.toFixed(4)}) translate(${-CX} ${-base})`;
}

function eyeShapes(
  kind: FaceEyes,
  r: number,
  lod: FaceLod,
  side: number,
  body: string,
): FaceShape[] {
  const strokeWidth = n2(r * (lod < 2 ? 0.5 : 0.4));
  const arc = (d: string): FaceShape => ({
    kind: "path",
    d,
    fill: "none",
    stroke: FACE_INK,
    strokeWidth,
  });
  if (kind === "happy")
    return [
      arc(`M${n2(-r * 0.9)} ${n2(r * 0.25)}Q0 ${n2(-r * 1.15)} ${n2(r * 0.9)} ${n2(r * 0.25)}`),
    ];
  if (kind === "closed")
    return [
      arc(`M${n2(-r * 0.9)} ${n2(r * 0.05)}Q0 ${n2(r * 0.85)} ${n2(r * 0.9)} ${n2(r * 0.05)}`),
    ];
  const shapes: FaceShape[] = [
    { kind: "ellipse", cx: 0, cy: 0, rx: n2(r), ry: n2(r * 1.12), fill: FACE_INK },
    {
      kind: "circle",
      cx: n2(-r * 0.32),
      cy: n2(-r * 0.4),
      r: n2(r * (lod < 2 ? 0.42 : 0.36)),
      fill: "#fff",
    },
  ];
  if (lod === 2)
    shapes.push({
      kind: "circle",
      cx: n2(r * 0.36),
      cy: n2(r * 0.38),
      r: n2(r * 0.16),
      fill: "#fff",
      opacity: 0.9,
    });
  if (kind === "worried") {
    const e = n2(r * 1.4);
    shapes.push({
      kind: "path",
      d: `M${-e} ${-e}H${e}V${n2(-r * 0.3)}H${-e}Z`,
      fill: body,
      transform: `rotate(${side * 14})`,
    });
  }
  return shapes;
}

function mouthShapes(kind: FaceMouthPose, style: FaceMouth, k: number, lod: FaceLod): FaceShape[] {
  const strokeWidth = lod < 2 ? 2.1 : 1.5;
  const scale = `scale(${k})`;
  const line = (d: string): FaceShape => ({
    kind: "path",
    d,
    fill: "none",
    stroke: FACE_INK,
    strokeWidth,
    transform: scale,
  });
  const solid = (d: string): FaceShape => ({
    kind: "path",
    d,
    fill: FACE_INK,
    stroke: FACE_INK,
    strokeWidth: 0.8,
    transform: scale,
  });
  switch (kind) {
    case "rest":
      if (style === "none") return [];
      return [
        line(
          style === "cat"
            ? "M-3.2 -0.6Q-1.6 1.9 0 -0.1Q1.6 1.9 3.2 -0.6"
            : "M-2.6 -0.5Q0 2.2 2.6 -0.5",
        ),
      ];
    case "o":
      return [
        { kind: "ellipse", cx: 0.6, cy: 0, rx: 1.4, ry: 1.7, fill: FACE_INK, transform: scale },
      ];
    case "open":
      return [solid("M-2.6 -0.8Q0 3.8 2.6 -0.8Z")];
    case "grin":
      return [
        solid("M-3.8 -1Q0 5.4 3.8 -1Z"),
        { kind: "ellipse", cx: 0, cy: 2.1, rx: 1.6, ry: 0.9, fill: TONGUE, transform: scale },
      ];
    case "flat":
      return [line("M-2.6 0.4Q-1.3 -0.5 0 0.4Q1.3 1.3 2.6 0.4")];
    case "tiny":
      return [
        {
          kind: "ellipse",
          cx: 0,
          cy: 0,
          rx: 0.9,
          ry: 1.1,
          fill: FACE_INK,
          opacity: 0.75,
          transform: scale,
        },
      ];
  }
}

function topperGroups(spec: FaceSpec, pts: Float32Array, lod: FaceLod, fill: string) {
  const edge = edgeColor(spec);
  const back: FaceGroup[] = [];
  const front: FaceGroup[] = [];
  const stemWidth = lod < 2 ? 2.6 : 1.8;
  const top = { x: pts[0] ?? CX, y: pts[1] ?? CY - R };
  const at = `translate(${top.x.toFixed(2)} ${(top.y + 1.5).toFixed(2)})`;
  if (spec.topper === "ears") {
    const i = Math.round(RAYS * 0.085);
    for (const [index, side] of [
      [RAYS - i, -1],
      [i, 1],
    ] as const) {
      const x = pts[index * 2] ?? CX;
      const y = pts[index * 2 + 1] ?? CY;
      back.push({
        transform: `translate(${x.toFixed(2)} ${(y + 2).toFixed(2)}) rotate(${side * 24})`,
        shapes: [
          {
            kind: "ellipse",
            cx: 0,
            cy: -4,
            rx: 7.5,
            ry: 8.5,
            fill,
            stroke: edge,
            strokeOpacity: 0.5,
            strokeWidth: lod < 2 ? 2.4 : 1.5,
          },
          { kind: "ellipse", cx: 0, cy: -4.6, rx: 3.6, ry: 4.6, fill: TONGUE, opacity: 0.55 },
        ],
      });
    }
  } else if (spec.topper === "sprout") {
    front.push({
      transform: at,
      shapes: [
        {
          kind: "path",
          d: "M0 0C0 -4 1 -7 0 -10",
          fill: "none",
          stroke: "oklch(0.62 0.13 140)",
          strokeWidth: stemWidth,
        },
        {
          kind: "path",
          d: "M0 -9C-2 -14 -8 -15 -10 -12C-8 -9 -3 -8 0 -9Z",
          fill: "oklch(0.78 0.15 138)",
        },
        {
          kind: "path",
          d: "M0 -10C2 -15 8 -17 11 -14C8 -10 3 -9 0 -10Z",
          fill: "oklch(0.74 0.15 145)",
        },
      ],
    });
  } else if (spec.topper === "antenna") {
    front.push({
      transform: at,
      shapes: [
        {
          kind: "path",
          d: "M0 0Q1.5 -5 0 -10",
          fill: "none",
          stroke: edge,
          strokeWidth: stemWidth,
        },
        {
          kind: "circle",
          cx: 0,
          cy: -12,
          r: 4,
          fill: `oklch(0.86 0.11 ${(spec.hue + 150) % 360})`,
          stroke: edge,
          strokeOpacity: 0.5,
          strokeWidth: 1.2,
        },
        { kind: "circle", cx: -1.2, cy: -13.2, r: 1.2, fill: "#fff", opacity: 0.8 },
      ],
    });
  }
  return { back, front };
}

// Features sit on a small sphere behind the face; gaze turns it, sliding them on a curve.
const HEAD_RADIUS = 24;

/** Where a feature lands for a gaze; pure so an animation clock can call it per frame. */
export function projectFeature(
  feature: Pick<FaceFeature, "kind" | "x0" | "y0">,
  gaze: readonly [number, number],
  eyeScale = 1,
  blink = 1,
) {
  const [gx, gy] = gaze;
  const yaw = gx * 0.26;
  const pitch = gy * 0.22;
  const lift = HEAD_RADIUS * Math.sin(pitch) * 0.8;
  const depth = feature.kind === "eye" ? 1 : 0.8;
  const a = Math.asin(clamp((feature.x0 - CX) / HEAD_RADIUS, -0.95, 0.95));
  const sxGaze = Math.max(0.45, Math.cos(a + yaw * depth) / Math.cos(a));
  const scale = feature.kind === "eye" ? eyeScale : 1;
  return {
    x: n2(CX + HEAD_RADIUS * Math.sin(a + yaw * depth)),
    y: n2(feature.y0 + lift * depth),
    sx: +(scale * sxGaze).toFixed(3),
    sy: +(scale * Math.cos(pitch) * blink).toFixed(3),
  };
}

export const leanTransform = (gaze: readonly [number, number]) =>
  `translate(${(gaze[0] * 1.4).toFixed(2)} ${(gaze[1] * 0.7).toFixed(2)})`;

export function faceGeometry(spec: FaceSpec, mood: FaceMood, lod: FaceLod): FaceGeometry {
  const p = FACE_POSES[mood];
  const pts = bodyPoints(spec);
  const d = pathFromPoints(pts);
  const fill = bodyColor(spec, p.faded);
  const { back, front } = topperGroups(spec, pts, lod, fill);

  const topY = pts[1] ?? CY - R;
  const hx = CX - R * spec.width * 0.38;
  const hy = topY + R * (spec.drop > 0 ? 0.5 : 0.36);
  const jelly = spec.dir === "B";

  const r = lod < 2 ? spec.eyeSize * 1.08 : spec.eyeSize;
  const gap = spec.eyeGap;
  const ey = CY - 4 + spec.eyeY;
  const mk = lod < 2 ? 1.5 : 1.2;
  const blushOpacity = Math.min(0.6, spec.blush * 0.6);

  const parts: Array<Omit<FaceFeature, "x" | "y" | "sx" | "sy">> = [];
  if (blushOpacity > 0.02) {
    for (const side of [-1, 1]) {
      parts.push({
        kind: "blush",
        x0: CX + side * (gap / 2 + r * 0.55),
        y0: ey + r * 1.05,
        blink: false,
        shapes: [
          {
            kind: "ellipse",
            cx: 0,
            cy: 0,
            rx: n2(r * 0.72),
            ry: n2(r * 0.4),
            fill: BLUSH,
            opacity: n2(blushOpacity),
          },
        ],
      });
    }
  }
  for (const side of [-1, 1]) {
    parts.push({
      kind: "eye",
      x0: CX + (side * gap) / 2,
      y0: ey,
      blink: p.eyes === "open" || p.eyes === "worried",
      shapes: eyeShapes(p.eyes, r, lod, side, fill),
    });
  }
  const mouth = mouthShapes(p.mouth, spec.mouth, mk, lod);
  if (mouth.length > 0) {
    parts.push({
      kind: "mouth",
      x0: CX,
      y0: ey + r * 1.05 + 3.2 * mk,
      blink: false,
      shapes: mouth,
    });
  }

  let base = CY;
  for (let i = 1; i < pts.length; i += 2) base = Math.max(base, pts[i] ?? base);
  base = n2(base);

  return {
    lod,
    viewBox: lod < 2 ? "13 17 74 74" : "0 0 100 100",
    shadow: lod === 2,
    pose: p,
    squash: aroundBase(base, { sx: p.squash[0], sy: p.squash[1] }),
    base,
    lean: leanTransform(p.gaze),
    body: {
      d,
      fill,
      stroke: edgeColor(spec),
      strokeWidth: lod < 2 ? 2.4 : 1.5,
      strokeOpacity: p.faded ? 0.3 : 0.5,
    },
    back,
    front,
    highlight: {
      cx: n2(hx),
      cy: n2(hy),
      rx: n2(R * 0.3),
      ry: n2(R * 0.17),
      rotate: -28,
      opacity: jelly ? 0.95 : 0.6,
    },
    sparkle: jelly && lod === 2 ? { cx: n2(hx + R * 0.32), cy: n2(hy - 3), r: 1.6 } : null,
    features: parts.map((part) => ({ ...part, ...projectFeature(part, p.gaze, p.eyeScale) })),
    thinkDots: lod === 2 && mood === "thinking",
    sleepZ: lod === 2 && mood === "offline",
  };
}

const GEOMETRY_CACHE_LIMIT = 256;
const geometryCache = new Map<string, FaceGeometry>();

/** faceGeometry with a small shared cache, so a sidebar of identical specs computes once. */
export function cachedFaceGeometry(spec: FaceSpec, mood: FaceMood, lod: FaceLod): FaceGeometry {
  const key = `${JSON.stringify(spec)}|${mood}|${lod}`;
  const hit = geometryCache.get(key);
  if (hit) return hit;
  const geometry = faceGeometry(spec, mood, lod);
  if (geometryCache.size >= GEOMETRY_CACHE_LIMIT) geometryCache.clear();
  geometryCache.set(key, geometry);
  return geometry;
}
