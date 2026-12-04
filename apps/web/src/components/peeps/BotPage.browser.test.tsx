import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import type { PeepsBot } from "./bots/botState";

const bot = (id: string): PeepsBot => ({
  key: `local:${id}`,
  environmentId: EnvironmentId.make("local"),
  projectId: ProjectId.make(id),
  workspaceRoot: `/home/a/.peeps/bots/${id}`,
  loaded: true,
  broken: false,
  file: {
    version: 1,
    id,
    name: id,
    model: null,
    mainThreadId: "thread:main",
    template: null,
    createdAt: "2026-12-02T09:00:00.000Z",
  },
});

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/bots">{children}</a>,
  useNavigate: () => () => {},
}));
vi.mock("~/components/ChatView", () => ({ default: () => <p>the chat</p> }));
vi.mock("~/components/ui/sidebar", () => ({
  SidebarInset: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("~/components/WorkspacePageHeader", () => ({
  WorkspacePageHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));
vi.mock("~/state/entities", () => ({ useQuietThreadShell: () => ({ id: "thread:main" }) }));
vi.mock("~/state/environments", () => ({ useEnvironmentIdentities: () => [] }));
vi.mock("~/state/shell", () => ({ useEnvironmentShellStatus: () => "live" }));
vi.mock("~/state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationAtom: () => Atom.make({ connection: { phase: "connected" } }),
    },
  };
});
vi.mock("./activity/BotActivityPanel", () => ({ BotActivityPanel: () => <p>activity</p> }));
vi.mock("./bots/BotSchedulePanel", () => ({
  BotSchedulePanel: ({ onOpenThread }: { onOpenThread: (id: ThreadId) => void }) => (
    <button type="button" onClick={() => onOpenThread(ThreadId.make("thread:run"))}>
      a run
    </button>
  ),
}));
vi.mock("./bots/BotSettingsPanel", () => ({ BotSettingsPanel: () => <p>settings</p> }));
vi.mock("./bots/BotWaitingNotice", () => ({ BotWaitingNotice: () => null }));
vi.mock("./bots/createBot", () => ({ startBotChat: async () => {} }));
vi.mock("./bots/botState", () => ({
  refreshBotFile: () => {},
  useBot: (_: string, id: string) => bot(id),
  useBotMood: () => ({ mood: "idle", thread: null }),
  useBotThreads: () => [],
}));

const { BotPage } = await import("./BotPage");

const show = async (id = "Sunny", width = 1400) => {
  await page.viewport(width, 800);
  return render(
    <RegistryContext value={appAtomRegistry}>
      <BotPage environmentId={EnvironmentId.make("local")} projectId={ProjectId.make(id)} />
    </RegistryContext>,
  );
};

const toggle = () => page.getByRole("button", { name: "Schedule, runs, activity, and settings" });
const panel = () => page.getByRole("button", { name: "a run" });

it.each([1400, 390])("opens on the chat with the panel closed, at %i px", async (width) => {
  localStorage.clear();
  await using _ = await show("Sunny", width);
  await expect.element(page.getByText("the chat")).toBeVisible();
  await expect.element(toggle()).toHaveAttribute("aria-pressed", "false");
  expect(panel().elements()).toEqual([]);
  // Opening a bot is no choice yet.
  expect(localStorage.length).toBe(0);
});

it("keeps the panel as the viewer left it, for every bot", async () => {
  localStorage.clear();
  {
    await using _ = await show("Sunny");
    await userEvent.click(toggle());
    await expect.element(panel()).toBeVisible();
    await expect.element(page.getByText("the chat")).toBeVisible();
  }
  {
    await using _ = await show("Pip");
    await expect.element(panel()).toBeVisible();
    await userEvent.click(toggle());
    expect(panel().elements()).toEqual([]);
  }
  await using _ = await show("Sunny");
  await expect.element(page.getByText("the chat")).toBeVisible();
  expect(panel().elements()).toEqual([]);
});

it("uncovers the chat on a narrow screen when a run is opened", async () => {
  localStorage.clear();
  await using _ = await show("Sunny", 390);
  await userEvent.click(toggle());
  await expect.element(page.getByText("the chat")).not.toBeVisible();
  await userEvent.click(panel());
  await expect.element(page.getByText("the chat")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Back to chat" })).toBeVisible();
});

it("says nothing about bot tools above the chat", async () => {
  localStorage.clear();
  await using _ = await show();
  await expect.element(page.getByText("the chat")).toBeVisible();
  expect(page.getByRole("status").elements()).toEqual([]);
  expect(page.getByText(/bot tools/i).elements()).toEqual([]);
});
