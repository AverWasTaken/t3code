import { useId, useLayoutEffect, useRef, type CSSProperties } from "react";

import { cn } from "~/lib/utils";

import { attachFaceMotion, type FaceMotionHandle } from "./faceClock";
import {
  cachedFaceGeometry,
  faceLod,
  type FaceGroup,
  type FaceMood,
  type FaceShape,
  type FaceSpec,
} from "./faceSpec";

const WHITE = { stopColor: "var(--color-white)" };
const BLACK = { stopColor: "var(--color-black)" };

export interface BotFaceProps {
  spec: FaceSpec;
  size: number;
  mood?: FaceMood;
  showStatusDot?: boolean;
  className?: string;
  /** Accessible name. Without it the face is decorative and hidden from screen readers. */
  title?: string;
  /** Never animate, e.g. a grid of small choices. Moods still change the pose. */
  still?: boolean;
}

function Shape({ shape }: { shape: FaceShape }) {
  const style = {
    fill: shape.fill,
    opacity: shape.opacity,
    stroke: shape.stroke,
    strokeWidth: shape.strokeWidth,
    strokeOpacity: shape.strokeOpacity,
    transform: shape.transform,
  };
  if (shape.kind === "path") {
    return <path d={shape.d} strokeLinecap="round" strokeLinejoin="round" {...style} />;
  }
  if (shape.kind === "ellipse") {
    return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...style} />;
  }
  return <circle cx={shape.cx} cy={shape.cy} r={shape.r} {...style} />;
}

const shapeKey = (shape: FaceShape) =>
  shape.kind === "path" ? shape.d : `${shape.kind}${shape.cx},${shape.cy}`;

function Shapes({ shapes }: { shapes: FaceShape[] }) {
  return shapes.map((shape) => <Shape key={shapeKey(shape)} shape={shape} />);
}

function Groups({ groups }: { groups: FaceGroup[] }) {
  return groups.map((group) => (
    <g key={group.transform} transform={group.transform}>
      <Shapes shapes={group.shapes} />
    </g>
  ));
}

export function BotFace({
  spec,
  size,
  mood = "idle",
  showStatusDot = true,
  className,
  title,
  still = false,
}: BotFaceProps) {
  // useId can contain characters that break url(#...) references.
  const id = `bf${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const lod = faceLod(size);
  const g = cachedFaceGeometry(spec, mood, lod);
  const dot = showStatusDot ? g.pose.dot : null;
  const dotSize = Math.min(28, Math.max(9, Math.round(size * 0.26)));
  const ring = Math.max(1.5, dotSize * 0.18);
  const dots = g.thinkDots && size > 48;
  const svgRef = useRef<SVGSVGElement>(null);
  const motionRef = useRef<FaceMotionHandle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this face with the shared animation clock until unmount
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handle = attachFaceMotion(svg);
    motionRef.current = handle;
    return () => {
      handle.detach();
      motionRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the new pose to the clock before paint so it tweens from the blend on screen
  useLayoutEffect(() => {
    motionRef.current?.update({ geometry: g, mood, dots, still });
  }, [g, mood, dots, still]);

  return (
    <span
      className={cn("relative inline-block shrink-0 leading-none", className)}
      style={{ width: size, height: size }}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-mood={mood}
    >
      <svg
        ref={svgRef}
        viewBox={g.viewBox}
        width={size}
        height={size}
        className={cn(
          "block overflow-visible",
          !still && "motion-safe:[&_*]:transition-[fill] motion-safe:[&_*]:duration-420",
        )}
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={`${id}-shade`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={WHITE} stopOpacity=".22" />
            <stop offset=".5" style={WHITE} stopOpacity="0" />
            <stop offset=".82" style={BLACK} stopOpacity="0" />
            <stop offset="1" style={BLACK} stopOpacity=".10" />
          </linearGradient>
          <radialGradient id={`${id}-hi`}>
            <stop offset="0" style={WHITE} stopOpacity=".85" />
            <stop offset=".6" style={WHITE} stopOpacity=".25" />
            <stop offset="1" style={WHITE} stopOpacity="0" />
          </radialGradient>
        </defs>
        {g.shadow ? (
          <ellipse cx="50" cy="94" rx="25" ry="2.8" className="fill-foreground" opacity={0.075} />
        ) : null}
        <g data-face-hop="">
          <g data-face-squash="" transform={g.squash || undefined}>
            <g data-face-lean="" transform={g.lean}>
              <Groups groups={g.back} />
              <path
                d={g.body.d}
                fill={g.body.fill}
                stroke={g.body.stroke}
                strokeWidth={g.body.strokeWidth}
                strokeOpacity={g.body.strokeOpacity}
              />
              <path d={g.body.d} fill={`url(#${id}-shade)`} />
              <ellipse
                cx={g.highlight.cx}
                cy={g.highlight.cy}
                rx={g.highlight.rx}
                ry={g.highlight.ry}
                transform={`rotate(${g.highlight.rotate} ${g.highlight.cx} ${g.highlight.cy})`}
                fill={`url(#${id}-hi)`}
                opacity={g.highlight.opacity}
              />
              {g.sparkle ? (
                <circle
                  cx={g.sparkle.cx}
                  cy={g.sparkle.cy}
                  r={g.sparkle.r}
                  className="fill-white"
                  opacity={0.8}
                />
              ) : null}
              {g.features.map((feature) => (
                <g
                  key={`${feature.kind}${feature.x0}`}
                  data-face-feature=""
                  transform={`translate(${feature.x} ${feature.y})`}
                >
                  <g transform={`scale(${feature.sx} ${feature.sy})`}>
                    <Shapes shapes={feature.shapes} />
                  </g>
                </g>
              ))}
              <Groups groups={g.front} />
            </g>
          </g>
        </g>
        {dots ? (
          <g data-face-dots="" className="fill-muted-foreground" opacity={0.7}>
            <circle cx="76" cy="18" r="1.8" />
            <circle cx="82.5" cy="11.5" r="2.4" />
            <circle cx="90" cy="5" r="3" />
          </g>
        ) : null}
        {g.sleepZ ? (
          <g className="fill-muted-foreground font-semibold" opacity={0.8}>
            <text x="76" y="20" fontSize="9">
              z
            </text>
            <text x="84" y="12" fontSize="7">
              z
            </text>
          </g>
        ) : null}
      </svg>
      {dot ? (
        <span
          className={cn(
            "absolute right-0 bottom-[4%] grid place-items-center rounded-full",
            dot === "warning" ? "bg-warning text-black/85" : "bg-destructive text-white",
          )}
          style={
            {
              width: dotSize,
              height: dotSize,
              boxShadow: `0 0 0 ${ring}px var(--bot-face-ring, var(--background))`,
            } satisfies CSSProperties
          }
        >
          {size >= 40 ? <StatusGlyph kind={dot} /> : null}
        </span>
      ) : null}
    </span>
  );
}

function StatusGlyph({ kind }: { kind: "warning" | "destructive" }) {
  return (
    <svg viewBox="0 0 10 10" className="block size-[62%]" aria-hidden="true">
      {kind === "warning" ? (
        <>
          <path d="M5 2v3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="5" cy="7.9" r=".95" fill="currentColor" />
        </>
      ) : (
        <path d="M3 3l4 4M7 3l-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      )}
    </svg>
  );
}
