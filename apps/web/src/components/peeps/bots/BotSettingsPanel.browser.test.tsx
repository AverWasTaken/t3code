import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";
import { specFromName } from "../faces/faceSpec";
import type { PeepsBot } from "./botState";

const saved = vi.hoisted(() => [] as unknown[]);

vi.mock("../permissions/BotPermissions", () => ({ BotPermissions: () => null }));
vi.mock("~/state/server", () => ({
  serverEnvironment: { scheduledTasksLive: () => "tasks", deleteScheduledTask: {} },
}));
vi.mock("~/state/shell", () => ({ shellEnvironment: { openInEditor: {} } }));
vi.mock("~/state/query", () => ({ useEnvironmentQuery: () => ({ data: { tasks: [] } }) }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => () => {} }));
vi.mock("../faces/FacePicker", () => ({ FacePicker: () => null }));
vi.mock("./BotModelPicker", () => ({ BotModelPicker: () => null, BotModelOptions: () => null }));
vi.mock("./botState", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const soul = Atom.make(AsyncResult.success({ contents: "# Sunny" }));
  return { botFileQuery: () => soul };
});
vi.mock("./createBot", () => ({
  defaultBotModel: () => null,
  removeBotProject: () => Promise.resolve(),
  saveBotFile: (_: unknown, file: unknown) => Promise.resolve(saved.push(file)),
  writeBotFile: () => Promise.resolve(),
}));

const { BotSettingsPanel } = await import("./BotSettingsPanel");

const show = (state: { loaded: boolean; broken: boolean }) => {
  saved.length = 0;
  const bot: PeepsBot = {
    key: "local:p",
    environmentId: EnvironmentId.make("local"),
    projectId: ProjectId.make("p"),
    workspaceRoot: "/home/a/.peeps/bots/sunny",
    ...state,
    file: {
      version: 1,
      id: "b",
      name: "Sunny",
      face: specFromName("Sunny", "mochi"),
      model: null,
      mainThreadId: "main",
      template: null,
      createdAt: "2026-12-02T09:00:00.000Z",
    },
  };
  return render(<BotSettingsPanel bot={bot} />);
};

it("saves a change and keeps the bot's chat", async () => {
  await using screen = await show({ loaded: true, broken: false });
  await userEvent.fill(screen.getByLabelText("Name"), "Wren");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() =>
    expect(saved).toEqual([expect.objectContaining({ name: "Wren", mainThreadId: "main" })]),
  );
});

it.each([
  ["could not be read", { loaded: true, broken: true }],
  ["is only remembered", { loaded: false, broken: false }],
])("never saves over a bot.json that %s, but the bot can be removed", async (_, state) => {
  await using screen = await show(state);
  await userEvent.fill(screen.getByLabelText("Name"), "Wren");
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Remove bot" })).toBeEnabled();
});
