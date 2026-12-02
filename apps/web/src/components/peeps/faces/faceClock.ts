// The one scheduler every face shares: a single timer for the next cue on the page and a single
// requestAnimationFrame that runs only while some face is mid-tween. Off-screen faces, still faces,
// reduced motion and hidden tabs get no cues at all.
import {
  aroundBase,
  leanTransform,
  projectFeature,
  type FaceGeometry,
  type FaceMood,
} from "./faceSpec";
import { FaceMotion, MotionBudget, type FaceFrame } from "./faceMotion";

export interface FaceMotionInput {
  geometry: FaceGeometry;
  mood: FaceMood;
  dots: boolean;
  still: boolean;
}

interface Parts {
  hop: Element | null;
  squash: Element | null;
  lean: Element | null;
  dots: Element | null;
  features: Array<{
    outer: Element;
    inner: Element | null;
    data: FaceGeometry["features"][number];
  }>;
}

interface Face {
  readonly svg: SVGSVGElement;
  readonly motion: FaceMotion;
  geometry: FaceGeometry | null;
  parts: Parts | null;
  still: boolean;
  visible: boolean;
  running: boolean;
}

const faces = new Set<Face>();
const byElement = new Map<Element, Face>();
let observer: IntersectionObserver | null = null;
let reducedMotion: MediaQueryList | null = null;
let frameId = 0;
let timerId: ReturnType<typeof setTimeout> | undefined;
let timerAt = Infinity;
let frameCount = 0;
let instances = 0;
let budget = new MotionBudget();

const now = () => performance.now();
const pageVisible = () => document.visibilityState !== "hidden";
const motionAllowed = (face: Face) =>
  face.visible && !face.still && pageVisible() && !reducedMotion?.matches;

function setTransform(el: Element | null, value: string) {
  if (!el || (el.getAttribute("transform") ?? "") === value) return;
  if (value) el.setAttribute("transform", value);
  else el.removeAttribute("transform");
}

function readParts(svg: SVGSVGElement, geometry: FaceGeometry): Parts {
  const outer = svg.querySelectorAll("[data-face-feature]");
  return {
    hop: svg.querySelector("[data-face-hop]"),
    squash: svg.querySelector("[data-face-squash]"),
    lean: svg.querySelector("[data-face-lean]"),
    dots: svg.querySelector("[data-face-dots]"),
    features: geometry.features.flatMap((data, i) => {
      const el = outer[i];
      return el ? [{ outer: el, inner: el.firstElementChild, data }] : [];
    }),
  };
}

function draw(face: Face, frame: FaceFrame) {
  const { parts, geometry } = face;
  if (!parts || !geometry) return;
  setTransform(parts.hop, aroundBase(geometry.base, frame.body));
  setTransform(
    parts.squash,
    aroundBase(geometry.base, { sx: frame.squash[0], sy: frame.squash[1] }),
  );
  setTransform(parts.lean, leanTransform(frame.gaze));
  for (const { outer, inner, data } of parts.features) {
    const at = projectFeature(data, frame.gaze, frame.eyeScale, data.blink ? frame.lid : 1);
    outer.setAttribute("transform", `translate(${at.x} ${at.y})`);
    inner?.setAttribute("transform", `scale(${at.sx} ${at.sy})`);
  }
  parts.dots?.setAttribute("opacity", String(+(0.7 * frame.dots).toFixed(3)));
}

function tick() {
  frameId = 0;
  frameCount++;
  const t = now();
  let more = false;
  for (const face of faces) {
    if (!face.running) continue;
    const frame = face.motion.frame(t);
    // Faces at 44 px and under paint every other frame; the last frame always lands.
    if (!frame.active || face.geometry?.lod === 2 || frameCount % 2 === 0) draw(face, frame);
    face.running = frame.active;
    more ||= frame.active;
  }
  if (more) frameId = requestAnimationFrame(tick);
  else budget.burstEnded(t);
}

function wake(face: Face, t: number) {
  face.running = true;
  if (frameId === 0 && pageVisible()) {
    budget.burstStarted(t);
    frameId = requestAnimationFrame(tick);
  }
}

function runningCount() {
  let count = 0;
  for (const face of faces) if (face.running) count++;
  return count;
}

function onTimer() {
  timerId = undefined;
  timerAt = Infinity;
  const t = now();
  for (const face of faces) {
    const at = face.motion.nextAt();
    if (at === null || at > t) continue;
    const allowed =
      budget.canStart(t, runningCount(), face.motion.mood === "needsYou") || face.running;
    if (face.motion.fire(t, allowed).length > 0) wake(face, t);
  }
  plan();
}

function plan() {
  let at = Infinity;
  for (const face of faces) at = Math.min(at, face.motion.nextAt() ?? Infinity);
  if (at === timerAt) return;
  if (timerId !== undefined) clearTimeout(timerId);
  timerId = undefined;
  timerAt = at;
  if (at !== Infinity) timerId = setTimeout(onTimer, Math.max(0, at - now()));
}

/** Re-checks whether a face may move; turning motion off snaps it to its resting pose. */
function refresh(face: Face, t = now()) {
  const allowed = motionAllowed(face);
  if (allowed === face.motion.motion) return;
  face.motion.setMotion(allowed, t);
  if (!allowed) {
    face.running = false;
    draw(face, face.motion.frame(t));
  }
}

function refreshAll() {
  const t = now();
  for (const face of faces) refresh(face, t);
  if (!pageVisible() && frameId !== 0) {
    cancelAnimationFrame(frameId);
    frameId = 0;
    budget.burstEnded(t);
  }
  plan();
}

function start() {
  reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  reducedMotion.addEventListener("change", refreshAll);
  document.addEventListener("visibilitychange", refreshAll);
  if (typeof IntersectionObserver === "undefined") return;
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const face = byElement.get(entry.target);
      if (!face) continue;
      face.visible = entry.isIntersecting;
      refresh(face);
    }
    plan();
  });
}

function stop() {
  observer?.disconnect();
  observer = null;
  reducedMotion?.removeEventListener("change", refreshAll);
  reducedMotion = null;
  document.removeEventListener("visibilitychange", refreshAll);
  if (frameId !== 0) cancelAnimationFrame(frameId);
  frameId = 0;
  if (timerId !== undefined) clearTimeout(timerId);
  timerId = undefined;
  timerAt = Infinity;
  budget = new MotionBudget();
}

export interface FaceMotionHandle {
  update(input: FaceMotionInput): void;
  detach(): void;
}

/** Registers a rendered face with the shared clock. Seeded per instance so copies never sync. */
export function attachFaceMotion(svg: SVGSVGElement): FaceMotionHandle {
  if (faces.size === 0) start();
  instances++;
  const face: Face = {
    svg,
    motion: new FaceMotion(Math.imul(instances, 0x9e3779b1)),
    geometry: null,
    parts: null,
    still: false,
    visible: true,
    running: false,
  };
  faces.add(face);
  byElement.set(svg, face);
  observer?.observe(svg);

  return {
    update({ geometry, mood, dots, still }) {
      const t = now();
      const changed = geometry !== face.geometry || still !== face.still;
      face.geometry = geometry;
      face.still = still;
      face.parts = readParts(svg, geometry);
      const actions = face.motion.setPose(
        { mood, lod: geometry.lod, pose: geometry.pose, dots },
        t,
        motionAllowed(face),
      );
      // Drawn before paint: the starting blend of a tween, or the current pose after a reset or
      // a spec change, over whatever React just wrote. A blink in progress keeps going.
      if (actions.length > 0 || changed) {
        const frame = face.motion.frame(t);
        draw(face, frame);
        if (frame.active) wake(face, t);
        else face.running = false;
      }
      plan();
    },
    detach() {
      faces.delete(face);
      byElement.delete(svg);
      observer?.unobserve(svg);
      if (faces.size === 0) stop();
      else plan();
    },
  };
}
