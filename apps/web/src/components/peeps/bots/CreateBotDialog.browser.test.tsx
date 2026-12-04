import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../../test/render";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import type { CreateBotInput } from "./createBot";

const state = vi.hoisted(() => ({
  machines: [] as { environmentId: string; label: string }[],
  created: [] as unknown[],
  hasEffort: true,
}));

vi.mock("~/state/environments", () => ({
  useConnectedEnvironmentIds: () => state.machines.map((machine) => machine.environmentId),
  useEnvironmentIdentities: () => state.machines,
  usePrimaryEnvironmentId: () => "desk",
}));
vi.mock("./createBot", () => ({
  defaultBotModel: (environmentId: string) => ({
    instanceId: "claudeAgent",
    model: `default-on-${environmentId}`,
  }),
  createBot: (input: CreateBotInput) => {
    state.created.push(input);
    return Promise.resolve({ environmentId: input.environmentId, projectId: "p", threadId: "t" });
  },
}));
// T3's picker needs a whole provider list; what matters here is where it is and what it is given.
vi.mock("./BotModelPicker", () => {
  type Props = {
    value: { model: string } | null;
    fallback: { model: string } | null;
    onChange: (model: unknown) => void;
  };
  return {
    BotModelPicker: ({ value, fallback, onChange }: Props) => (
      <button type="button" onClick={() => onChange({ instanceId: "codex", model: "picked" })}>
        {`model ${(value ?? fallback)?.model}`}
      </button>
    ),
    BotEffortField: ({ label }: { label: string }) =>
      state.hasEffort ? <button type="button">{label}</button> : null,
  };
});

const DESK = { environmentId: EnvironmentId.make("desk"), label: "Desk" };
const SERVER = { environmentId: EnvironmentId.make("server"), label: "Server" };

async function openJobStep({ machines = [DESK], hasEffort = true } = {}) {
  state.machines = machines;
  state.created = [];
  state.hasEffort = hasEffort;
  const { CreateBotDialogHost, openCreateBot } = await import("./CreateBotDialog");
  openCreateBot();
  const screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <CreateBotDialogHost />
    </RegistryContext>,
  );
  // Two steps, name and job; no face.
  expect(page.getByText("Face", { exact: true }).elements()).toHaveLength(0);
  await expect.element(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await userEvent.type(page.getByLabelText("What should we call it?"), "Wren{Enter}");
  await expect.element(page.getByLabelText("What is it for?")).toHaveFocus();
  return screen;
}

it("shows the default model on the job step and keeps it when left alone", async () => {
  await using _ = await openJobStep();
  await expect.element(page.getByText("model default-on-desk")).toBeVisible();
  // One machine is nothing to choose.
  expect(page.getByText("Runs on").elements()).toHaveLength(0);
  await userEvent.type(page.getByLabelText("What is it for?"), "Watch the build.");
  await userEvent.click(page.getByRole("button", { name: "Create bot" }));
  await vi.waitFor(() =>
    expect(state.created).toEqual([
      expect.objectContaining({ name: "Wren", purpose: "Watch the build.", model: null }),
    ]),
  );
});

it("creates the bot with the picked model", async () => {
  await using _ = await openJobStep();
  await userEvent.click(page.getByText("model default-on-desk"));
  await userEvent.type(page.getByLabelText("What is it for?"), "Watch the build.");
  await userEvent.click(page.getByRole("button", { name: "Create bot" }));
  await vi.waitFor(() =>
    expect(state.created).toEqual([
      expect.objectContaining({ model: { instanceId: "codex", model: "picked" } }),
    ]),
  );
});

it("starts the job empty when Enter leaves the name step", async () => {
  await using _ = await openJobStep();
  await expect.element(page.getByLabelText("What is it for?")).toHaveValue("");
});

it("shows effort beside the model, and nothing for a model without one", async () => {
  {
    await using _ = await openJobStep();
    await expect.element(page.getByRole("button", { name: "Effort" })).toBeVisible();
    expect(page.getByText("Advanced").elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Close" }));
  }
  await using _ = await openJobStep({ hasEffort: false });
  expect(page.getByRole("button", { name: "Effort" }).elements()).toHaveLength(0);
});

it("asks for the machine beside the model, and starts over from that machine's default", async () => {
  await using _ = await openJobStep({ machines: [DESK, SERVER] });
  await userEvent.click(page.getByText("model default-on-desk"));
  await expect.element(page.getByText("model picked")).toBeVisible();
  await userEvent.click(page.getByRole("combobox", { name: "Runs on" }));
  await userEvent.click(page.getByRole("option", { name: "Server" }));
  await expect.element(page.getByText("model default-on-server")).toBeVisible();
});
