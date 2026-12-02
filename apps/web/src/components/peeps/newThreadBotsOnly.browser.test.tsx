import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import * as primaryAuth from "~/environments/primary/auth";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { installChatRouteCommands } from "~/shortcuts/chatRouteCommands";
import { installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("~/components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));

// The fake environment's one project is a bot.
vi.mock(import("./bots/botFolder"), async (original) => ({
  ...(await original()),
  isInBotsRoot: () => true,
}));

vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  return {
    ...(await original()),
    primaryServerKeybindingsAtom: Atom.make(
      compileResolvedKeybindingsConfig([{ key: "mod+shift+o", command: "chat.new" }]),
    ),
  };
});

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it.each([
  ["the normal sidebar", false],
  ["the folder sidebar", true],
])("does something useful for New thread with bots only, in %s", async (_label, folders) => {
  using _environment = installFakeEnvironment([]);
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    boringSidebarEnabled: folders,
  });
  await page.viewport(1400, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/bots"] }));
  // The app does this at startup, outside AppRoot.
  using commands = new DisposableStack();
  commands.defer(installChatRouteCommands(router));
  await router.load();
  // AppRoot owns the application router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const path = () => router.state.location.pathname;
  const startPage = screen.getByText("What should we work on?");
  const addProject = page.getByRole("dialog");

  const pencil = screen.getByRole("button", { name: "New thread", exact: true });
  await pencil.click();
  await vi.waitFor(() => expect(path()).toBe("/"));
  await expect.element(startPage).toBeVisible();

  // Already there: the next click has to show something too.
  await pencil.click();
  await expect.element(addProject).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(addProject).not.toBeInTheDocument();

  await router.navigate({ to: "/bots" });
  await userEvent.keyboard("{Control>}{Shift>}o{/Shift}{/Control}");
  await vi.waitFor(() => expect(path()).toBe("/"));
  expect(router.state.matches.some((match) => match.routeId.includes("draft"))).toBe(false);
});
