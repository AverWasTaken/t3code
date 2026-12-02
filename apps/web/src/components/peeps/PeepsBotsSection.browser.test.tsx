import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { specFromName } from "./faces/faceSpec";
import type { BotMoodResult } from "./bots/botMood";
import type { PeepsBot } from "./bots/botState";

const state = vi.hoisted(() => ({
  bots: [] as PeepsBot[],
  moods: new Map<string, BotMoodResult>(),
}));

vi.mock("./bots/botState", () => ({
  useBots: () => state.bots,
  useBotMood: (bot: PeepsBot) => state.moods.get(bot.key) ?? { mood: "idle", thread: null },
  usePeepsVisibleProjects: <T,>(projects: T) => projects,
  usePeepsVisibleThreadShells: <T,>(threads: T) => threads,
}));

function setup(names: readonly string[]) {
  state.moods.clear();
  state.bots = names.map((name, index) => {
    const projectId = ProjectId.make(`p${index}`);
    const environmentId = EnvironmentId.make("local");
    return {
      key: `local:${projectId}`,
      environmentId,
      projectId,
      workspaceRoot: `/home/a/.peeps/bots/${name.toLowerCase()}`,
      loaded: true,
      broken: false,
      file: {
        version: 1,
        id: `b${index}`,
        name,
        face: specFromName(name, "mochi"),
        model: null,
        mainThreadId: null,
        template: null,
        createdAt: "2026-12-02T09:00:00.000Z",
      },
    };
  });
}

it("offers a first bot when there are none", async () => {
  setup([]);
  const { PeepsBotsSection } = await import("./PeepsBotsSection");
  await using screen = await render(<PeepsBotsSection />);
  await expect.element(screen.getByRole("button", { name: "Make your first bot" })).toBeVisible();
});

it("lists bots with what they are doing and folds a long list", async () => {
  setup(["Wren", "Momo", "Pip", "Kiki", "Bun", "Nori", "Yuzu", "Fig"]);
  state.moods.set("local:p2", {
    mood: "needsYou",
    thread: { title: "run pnpm test?" } as BotMoodResult["thread"],
  });
  const { PeepsBotsSection } = await import("./PeepsBotsSection");
  await using screen = await render(<PeepsBotsSection />);

  const links = screen
    .getByRole("link")
    .elements()
    .map((link) => link.textContent ?? "");
  // The heading link, then the first six bots by name.
  expect(links.slice(1)).toEqual([
    expect.stringContaining("Bun"),
    expect.stringContaining("Fig"),
    expect.stringContaining("Kiki"),
    expect.stringContaining("Momo"),
    expect.stringContaining("Nori"),
    expect.stringContaining("Pip"),
  ]);
  await expect.element(screen.getByText("Needs you: run pnpm test?")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Show all 8" }));
  await expect.element(screen.getByText("Yuzu")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Show fewer" })).toBeVisible();
});
