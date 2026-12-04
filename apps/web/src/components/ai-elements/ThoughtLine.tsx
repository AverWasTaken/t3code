// React Bits' ThoughtLine (TypeScript + Tailwind), fitted to T3: theme tokens instead of a color prop,
// CSS animations that pause off screen instead of motion, lucide instead of hugeicons, and a timer slot
// so the clock is T3's (from the turn's real start, on the server's clock). T3 virtualizes the line and
// each step as separate rows, so the head and the steps are separate parts.
import "./thought-line.css";

import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
// oxlint-disable-next-line t3code/no-sparkles-icon -- React Bits' own glyph; the owner wants it here.
import { SparklesIcon } from "lucide-react";
import {
  createContext,
  use,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

export type ThoughtLineGlyph = "sparkle" | "dot" | "none" | ReactNode;
export type ThoughtLineStepState = "done" | "current" | "failed";

const BLUR_PX = 2;
// Keyframes are in thought-line.css. They run only while observeVisibleAnimation says the element is
// on screen and motion is allowed.
const breath: CSSProperties = {
  animation: "thought-line-breath 1.6s cubic-bezier(0.77, 0, 0.175, 1) infinite",
  animationPlayState: "var(--visible-animation-state, paused)",
};
const sheen: CSSProperties = {
  backgroundImage:
    "linear-gradient(100deg, color-mix(in srgb, currentColor 45%, transparent) 30%, var(--foreground) 50%, color-mix(in srgb, currentColor 45%, transparent) 70%)",
  backgroundSize: "250% 100%",
  backgroundPosition: "125% 0",
  backgroundClip: "text",
  WebkitTextFillColor: "transparent",
  animation: "thought-line-shimmer 1.8s linear infinite",
  animationPlayState: "var(--visible-animation-state, paused)",
};

function Glyph({ glyph, working }: { glyph: ThoughtLineGlyph; working: boolean }) {
  if (glyph === "none") return null;
  return (
    <span
      aria-hidden
      style={working ? breath : undefined}
      className={cn(
        "inline-flex size-[1.1em] flex-none items-center justify-center text-(--tl-glyph) transition-opacity duration-(--tl-settle) [&>svg]:size-full",
        !working && "opacity-55",
      )}
    >
      {glyph === "sparkle" ? (
        <SparklesIcon strokeWidth={2} />
      ) : glyph === "dot" ? (
        <span className="size-[0.5em] rounded-full bg-current" />
      ) : (
        glyph
      )}
    </span>
  );
}

const stackItemClassName =
  "w-max [grid-area:1/1] opacity-0 blur-(--tl-blur) transition-[opacity,filter] duration-(--tl-settle) ease-out data-active:blur-none motion-reduce:blur-none";

export function ThoughtLineHead({
  working,
  label,
  doneLabel,
  timer,
  glyph = "sparkle",
  tone = "default",
  shimmer = true,
  open,
  onOpenChange,
  trailing,
  accessibleLabel,
  toggleProps,
  className,
}: {
  working: boolean;
  label: ReactNode;
  doneLabel: ReactNode;
  /** The live clock while working, e.g. T3's tickTextContent span. */
  timer?: ReactNode;
  glyph?: ThoughtLineGlyph;
  tone?: "default" | "destructive";
  shimmer?: boolean;
  /** Given with onOpenChange, the line is the toggle for its steps. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trailing?: ReactNode;
  accessibleLabel?: string | undefined;
  /** Extra attributes for the toggle button, e.g. a scroll-anchor opt-out. */
  toggleProps?: Omit<ComponentProps<"button">, "type" | "onClick" | "className" | "children"> & {
    [data: `data-${string}`]: string | boolean | undefined;
  };
  className?: string;
}) {
  const toggles = onOpenChange !== undefined;
  const content = (
    <>
      <Glyph glyph={glyph} working={working} />
      <span className="inline-grid min-w-0">
        <span
          data-active={working ? "" : undefined}
          className={cn(stackItemClassName, "data-active:opacity-100")}
        >
          <span className="inline-block" style={working && shimmer ? sheen : undefined}>
            {label}
          </span>
        </span>
        <span
          data-active={working ? undefined : ""}
          className={cn(stackItemClassName, "truncate data-active:opacity-100")}
        >
          {doneLabel}
        </span>
      </span>
      {working && timer ? <span className="tabular-nums opacity-80">{timer}</span> : null}
      {toggles ? (
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-[1em] flex-none opacity-55 transition-transform duration-200 ease-out",
            !open && "-rotate-90",
          )}
        />
      ) : null}
    </>
  );
  const lineClassName =
    "relative inline-flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap rounded-md text-start";
  return (
    <div
      ref={working ? observeVisibleAnimation : undefined}
      data-slot="thought-line"
      data-working={working ? "" : undefined}
      data-open={open ? "" : undefined}
      className={cn(
        "group/thought-line flex min-h-6 w-full min-w-0 items-center gap-2 px-0.5 text-sm leading-relaxed font-medium text-muted-foreground",
        tone === "destructive" && "text-destructive",
        className,
      )}
      style={
        {
          "--tl-glyph": "currentColor",
          "--tl-settle": "350ms",
          "--tl-blur": `${BLUR_PX}px`,
        } as CSSProperties
      }
    >
      {toggles ? (
        <button
          {...toggleProps}
          type="button"
          aria-label={accessibleLabel}
          aria-expanded={open === true}
          onClick={() => onOpenChange(!open)}
          className={cn(
            lineClassName,
            "cursor-pointer transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          )}
        >
          {content}
        </button>
      ) : (
        <span className={lineClassName}>{content}</span>
      )}
      {trailing}
    </div>
  );
}

const StepContext = createContext<ThoughtLineStepState | null>(null);

/** The state of the ThoughtLine step around a row, or null outside one. */
export function useThoughtLineStep() {
  return use(StepContext);
}

export function ThoughtLineSteps({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="thought-line-steps"
      className={cn("flex min-w-0 flex-col gap-0.5 ps-5.5", className)}
    >
      {children}
    </div>
  );
}

export function ThoughtLineStep({
  state,
  children,
}: {
  state: ThoughtLineStepState;
  children: ReactNode;
}) {
  return (
    <StepContext value={state}>
      <div
        data-slot="thought-line-step"
        data-state={state}
        className="group/step min-w-0 translate-y-0 opacity-100 transition-[opacity,translate] duration-200 ease-out starting:-translate-y-1 starting:opacity-0 motion-reduce:translate-y-0"
      >
        {children}
      </div>
    </StepContext>
  );
}

export function ThoughtLineStepMark({ state }: { state: ThoughtLineStepState }) {
  return (
    <span aria-hidden className="inline-grid size-[1em] flex-none place-items-center">
      {state === "done" ? (
        <CheckIcon strokeWidth={2.5} className="size-full opacity-55" />
      ) : state === "failed" ? (
        <XIcon strokeWidth={2.5} className="size-full text-destructive" />
      ) : (
        <i
          ref={observeVisibleAnimation}
          style={breath}
          className="block size-[0.4em] rounded-full bg-current"
        />
      )}
    </span>
  );
}
