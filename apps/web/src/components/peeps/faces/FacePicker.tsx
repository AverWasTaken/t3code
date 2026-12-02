import { ChevronDownIcon, ShuffleIcon } from "lucide-react";
import { msg, useMessages, type Msg } from "gt-react";
import { useId, useState, type CSSProperties } from "react";

import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Label } from "~/components/ui/label";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

import { BotFace } from "./BotFace";
import {
  FACE_RANGES,
  FACE_STYLES,
  bodyColor,
  faceStyleOf,
  maxEyeGap,
  normalizeFaceSpec,
  specFromName,
  type FaceMouth,
  type FaceSpec,
  type FaceStyle,
  type FaceTopper,
} from "./faceSpec";

// Every visible string in the picker, in one place for copy review.
const FACE_PICKER_COPY = {
  previewLabel: (name: string) => msg`Face for ${{ name }}`,
  previewLabelUnnamed: msg("Bot face"),
  styleLabel: msg("Face style"),
  styles: {
    mochi: msg("Mochi"),
    jelly: msg("Jelly drop"),
    critter: msg("Critter"),
  } satisfies Record<FaceStyle, string | Msg>,
  variantsLabel: msg("Faces in this style"),
  variantLabel: (index: number) => msg`Face ${{ index }}`,
  reroll: msg("New faces"),
  advanced: msg({ context: "section with fine-grained face controls" })`Advanced`,
  sliders: {
    width: msg("Width"),
    round: msg("Squareness"),
    drop: msg("Pointy top"),
    eyeSize: msg("Eye size"),
    eyeGap: msg("Eye spacing"),
    eyeY: msg("Eye height"),
    blush: msg("Blush"),
    hue: msg("Color"),
  },
  mouthLabel: msg("Mouth"),
  mouths: {
    smile: msg("Smile"),
    cat: msg({ context: "cat-shaped mouth on a face" })`Cat`,
    none: msg("Mood only"),
  } satisfies Record<FaceMouth, string | Msg>,
  topperLabel: msg({ context: "thing on top of a face: ears, sprout or antenna" })`On top`,
  toppers: {
    none: msg("Nothing"),
    ears: msg("Ears"),
    sprout: msg("Sprout"),
    antenna: msg("Antenna"),
  } satisfies Record<FaceTopper, string | Msg>,
};

const VARIANT_COUNT = 5;
const MOUTHS: readonly FaceMouth[] = ["smile", "cat", "none"];
const TOPPERS: readonly FaceTopper[] = ["none", "ears", "sprout", "antenna"];

type SliderKey = keyof typeof FACE_PICKER_COPY.sliders;

const slidersFor = (style: FaceStyle): SliderKey[] => [
  "width",
  "round",
  ...(style === "jelly" ? (["drop"] as const) : []),
  "eyeSize",
  "eyeGap",
  "eyeY",
  "blush",
  "hue",
];

const formatValue = (key: SliderKey, value: number) =>
  key === "hue" || key === "eyeGap" ? String(Math.round(value)) : value.toFixed(2);

export interface FacePickerProps {
  value: FaceSpec;
  onChange: (spec: FaceSpec) => void;
  nameHint?: string;
  /** Text the faces are drawn from (the bot id). Defaults to the starting face's seed. */
  seedText?: string;
  /** Leaves out the fine-grained controls, which the bot's Settings have. */
  simple?: boolean;
}

export function FacePicker({
  value,
  onChange,
  nameHint,
  seedText,
  simple = false,
}: FacePickerProps) {
  const id = useId();
  const m = useMessages();
  const [fallbackSeedText] = useState(() => String(value.seed));
  const [start, setStart] = useState(0);
  const text = seedText ?? fallbackSeedText;
  const style = faceStyleOf(value);
  const variants = Array.from({ length: VARIANT_COUNT }, (_, i) =>
    specFromName(text, style, start + i),
  );
  const selected = variants.findIndex((variant) => variant.seed === value.seed);
  const name = nameHint?.trim();

  const changeStyle = (next: FaceStyle) => {
    if (next === style) return;
    // Same seed text and slot in the new style; the hue carries over so the bot stays recognisable.
    const spec = specFromName(text, next, start + Math.max(0, selected));
    onChange({ ...spec, hue: value.hue });
  };

  const reroll = () => {
    const next = start + VARIANT_COUNT;
    setStart(next);
    onChange(specFromName(text, style, next));
  };

  const tweak = (patch: Partial<FaceSpec>) => {
    onChange(normalizeFaceSpec({ ...value, ...patch }) ?? value);
  };

  return (
    <div className="@container flex flex-col gap-4">
      <div className="flex flex-col items-center gap-4 @lg:flex-row @lg:items-start">
        <div className="grid size-28 shrink-0 place-items-center rounded-xl bg-muted/40">
          <BotFace
            spec={value}
            size={96}
            title={
              name
                ? m(FACE_PICKER_COPY.previewLabel(name))
                : m(FACE_PICKER_COPY.previewLabelUnnamed)
            }
          />
        </div>
        <div className="flex w-full min-w-0 flex-col gap-3">
          <ToggleGroup
            aria-label={m(FACE_PICKER_COPY.styleLabel)}
            className="w-full *:flex-1"
            value={[style]}
            onValueChange={(next) => {
              const picked = FACE_STYLES.find((option) => option === next[0]);
              if (picked) changeStyle(picked);
            }}
          >
            {FACE_STYLES.map((option) => (
              <Toggle key={option} value={option}>
                {m(FACE_PICKER_COPY.styles[option])}
              </Toggle>
            ))}
          </ToggleGroup>
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label={m(FACE_PICKER_COPY.variantsLabel)}
            >
              {variants.map((variant, i) => (
                <button
                  key={variant.seed}
                  type="button"
                  aria-label={m(FACE_PICKER_COPY.variantLabel(start + i + 1))}
                  aria-pressed={i === selected}
                  className={cn(
                    "grid size-11 place-items-center rounded-lg border border-transparent outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    i === selected && "border-primary bg-primary/8",
                  )}
                  onClick={() => onChange(variant)}
                >
                  <BotFace spec={i === selected ? value : variant} size={34} still />
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" onClick={reroll}>
              <ShuffleIcon />
              {m(FACE_PICKER_COPY.reroll)}
            </Button>
          </div>
        </div>
      </div>

      {simple ? null : (
        <Collapsible>
          <CollapsibleTrigger className="group/advanced inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ChevronDownIcon className="size-3.5 transition-transform group-data-panel-open/advanced:rotate-180 motion-reduce:transition-none" />
            {m(FACE_PICKER_COPY.advanced)}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="grid gap-3 pt-3 @2xl:grid-cols-2 @2xl:gap-x-6">
              {slidersFor(style).map((key) => {
                const range = FACE_RANGES[key];
                const max =
                  key === "eyeGap"
                    ? Math.max(range.min, Math.min(range.max, maxEyeGap(value)))
                    : range.max;
                const current = value[key];
                const progress = max > range.min ? (current - range.min) / (max - range.min) : 0;
                const sliderStyle = {
                  "--settings-slider-progress": `${progress * 100}%`,
                  "--settings-slider-fill-offset": `${0.5 - progress}rem`,
                } as CSSProperties;
                const inputId = `${id}-${key}`;
                return (
                  <div
                    key={key}
                    className="grid grid-cols-[6.5rem_minmax(0,1fr)_3rem] items-center gap-2"
                  >
                    <Label htmlFor={inputId}>{m(FACE_PICKER_COPY.sliders[key])}</Label>
                    <input
                      id={inputId}
                      type="range"
                      className="settings-slider w-full min-w-0"
                      min={range.min}
                      max={max}
                      step={range.step}
                      value={current}
                      style={sliderStyle}
                      onChange={(event) => tweak({ [key]: Number(event.currentTarget.value) })}
                    />
                    <output
                      htmlFor={inputId}
                      className="flex items-center justify-end gap-1.5 text-xs tabular-nums text-muted-foreground"
                    >
                      {key === "hue" ? (
                        <span
                          className="size-3 rounded-full"
                          style={{ background: bodyColor(value) }}
                          aria-hidden="true"
                        />
                      ) : null}
                      {formatValue(key, current)}
                    </output>
                  </div>
                );
              })}
              <div className="flex flex-col gap-1.5">
                <span className="text-sm text-muted-foreground">
                  {m(FACE_PICKER_COPY.mouthLabel)}
                </span>
                <ToggleGroup
                  aria-label={m(FACE_PICKER_COPY.mouthLabel)}
                  className="w-full *:flex-1"
                  value={[value.mouth]}
                  onValueChange={(next) => {
                    const mouth = MOUTHS.find((option) => option === next[0]);
                    if (mouth) tweak({ mouth });
                  }}
                >
                  {MOUTHS.map((option) => (
                    <Toggle key={option} value={option}>
                      {m(FACE_PICKER_COPY.mouths[option])}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
              {style === "critter" ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm text-muted-foreground">
                    {m(FACE_PICKER_COPY.topperLabel)}
                  </span>
                  <ToggleGroup
                    aria-label={m(FACE_PICKER_COPY.topperLabel)}
                    className="w-full *:flex-1"
                    value={[value.topper]}
                    onValueChange={(next) => {
                      const topper = TOPPERS.find((option) => option === next[0]);
                      if (topper) tweak({ topper });
                    }}
                  >
                    {TOPPERS.map((option) => (
                      <Toggle key={option} value={option}>
                        {m(FACE_PICKER_COPY.toppers[option])}
                      </Toggle>
                    ))}
                  </ToggleGroup>
                </div>
              ) : null}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </div>
  );
}
