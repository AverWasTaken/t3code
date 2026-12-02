import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../../test/render";
import { BotFace } from "./BotFace";
import { FacePicker } from "./FacePicker";
import { FACE_STYLES, specFromName, type FaceSpec } from "./faceSpec";

import "~/index.css";

describe("BotFace", () => {
  it.each(FACE_STYLES)("draws a %s face at every size class", async (style) => {
    const spec = specFromName("Wren", style);
    await using screen = await render(
      <div>
        {[20, 34, 96].map((size) => (
          <BotFace key={size} spec={spec} size={size} title={`Wren ${size}`} />
        ))}
      </div>,
    );

    const box = (size: number) => screen.getByRole("img", { name: `Wren ${size}` }).element();
    expect(box(20).querySelector("svg")).toHaveAttribute("viewBox", "13 17 74 74");
    expect(box(34).querySelector("svg")).toHaveAttribute("viewBox", "13 17 74 74");
    expect(box(96).querySelector("svg")).toHaveAttribute("viewBox", "0 0 100 100");
    expect(box(96).getBoundingClientRect().width).toBe(96);
  });

  it("gives every face its own gradient ids", async () => {
    const spec = specFromName("Momo", "mochi");
    await using screen = await render(
      <div>
        <BotFace spec={spec} size={34} />
        <BotFace spec={spec} size={34} />
      </div>,
    );

    const ids = [...screen.container.querySelectorAll("linearGradient")].map((el) => el.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("shows a status dot only for needs-you and stuck", async () => {
    const spec = specFromName("Pip", "jelly");
    await using screen = await render(
      <div>
        <BotFace spec={spec} size={34} mood="idle" title="idle" />
        <BotFace spec={spec} size={34} mood="needsYou" title="needs" />
        <BotFace spec={spec} size={34} mood="stuck" title="stuck" />
        <BotFace spec={spec} size={34} mood="stuck" showStatusDot={false} title="quiet" />
      </div>,
    );

    const dot = (name: string) =>
      screen.getByRole("img", { name }).element().querySelector(":scope > span");
    expect(dot("idle")).toBeNull();
    expect(dot("needs")).toHaveClass("bg-warning");
    expect(dot("stuck")).toHaveClass("bg-destructive");
    expect(dot("quiet")).toBeNull();
  });

  it("hides a face without a title from screen readers", async () => {
    await using screen = await render(<BotFace spec={specFromName("Bo", "critter")} size={34} />);

    expect(screen.container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});

function PickerHarness({ onSpec }: { onSpec: (spec: FaceSpec) => void }) {
  const [spec, setSpec] = useState(() => specFromName("bot-1", "mochi"));
  return (
    <FacePicker
      value={spec}
      seedText="bot-1"
      nameHint="Juniper"
      onChange={(next) => {
        setSpec(next);
        onSpec(next);
      }}
    />
  );
}

describe("FacePicker", () => {
  it("switches style from the same seed text and keeps the hue", async () => {
    const seen: FaceSpec[] = [];
    await using screen = await render(<PickerHarness onSpec={(spec) => seen.push(spec)} />);
    const startHue = specFromName("bot-1", "mochi").hue;

    await screen.getByRole("button", { name: "Critter" }).click();

    expect(seen.at(-1)).toEqual({ ...specFromName("bot-1", "critter"), hue: startHue });
    expect(screen.getByRole("img", { name: "Face for Juniper" })).toBeVisible();
  });

  it("rerolls to a new row of faces in the same style", async () => {
    const seen: FaceSpec[] = [];
    await using screen = await render(<PickerHarness onSpec={(spec) => seen.push(spec)} />);

    await screen.getByRole("button", { name: "New faces" }).click();

    expect(seen.at(-1)).toEqual(specFromName("bot-1", "mochi", 5));
    expect(screen.getByRole("button", { name: "Face 6" })).toHaveAttribute("aria-pressed", "true");
  });
});
