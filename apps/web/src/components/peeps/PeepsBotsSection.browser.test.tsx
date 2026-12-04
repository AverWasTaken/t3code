import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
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
  await using screen = await render(
    <SidebarProvider>
      <PeepsBotsSection />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "Make your first bot" })).toBeVisible();
});

it("lists bots with what they are doing and folds a long list", async () => {
  setup(["Wren", "Momo", "Pip", "Kiki", "Bun", "Nori", "Yuzu", "Fig"]);
  state.moods.set("local:p2", {
    mood: "needsYou",
    thread: { title: "run pnpm test?" } as BotMoodResult["thread"],
  });
  const { PeepsBotsSection } = await import("./PeepsBotsSection");
  await using screen = await render(
    <SidebarProvider>
      <PeepsBotsSection />
    </SidebarProvider>,
  );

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
  // One line per bot like a thread row: a word on the right, the whole line on hover.
  await expect.element(screen.getByText("Needs you", { exact: true })).toBeVisible();
  await expect.element(screen.getByTitle("Needs you: run pnpm test?")).toBeVisible();
  // Bots with nothing going on show only their name.
  expect(screen.getByText("Ready", { exact: true }).elements()).toHaveLength(0);
  expect(screen.container.querySelectorAll("li svg, li canvas")).toHaveLength(0);

  await userEvent.click(screen.getByRole("button", { name: "Show all 8" }));
  await expect.element(screen.getByText("Yuzu")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Show fewer" })).toBeVisible();
});

it("does not repeat the bot's name when its own chat is what it is busy with", async () => {
  setup(["Wren", "Momo"]);
  state.bots = state.bots.map((bot) => ({ ...bot, file: { ...bot.file, mainThreadId: "main" } }));
  state.moods.set("local:p0", {
    mood: "done",
    thread: { id: "main", title: "Wren" } as BotMoodResult["thread"],
  });
  state.moods.set("local:p1", {
    mood: "working",
    thread: { id: "run", title: "Morning summary" } as BotMoodResult["thread"],
  });
  const { PeepsBotsSection } = await import("./PeepsBotsSection");
  await using screen = await render(
    <SidebarProvider>
      <PeepsBotsSection />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("Done", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Working", { exact: true })).toBeVisible();
  await expect.element(screen.getByTitle("Working: Morning summary")).toBeVisible();
  expect(screen.getByRole("link", { name: /Wren/ }).element().getAttribute("title")).toBe("Done");
});
