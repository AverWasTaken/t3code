import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "../../../index.css";
import { render } from "../../../../test/render";
import type { PeepsBackgroundState, PeepsDesktopBridge } from "./peepsDesktop";

vi.mock("~/components/settings/settingsLayout", () => ({
  SettingsSection: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
  SettingsRow: ({
    title,
    description,
    status,
    control,
  }: Record<"title" | "description" | "status" | "control", React.ReactNode>) => (
    <div>
      {title}
      <p>{description}</p>
      {status}
      {control}
    </div>
  ),
}));

const { PeepsSettings } = await import("./PeepsSettings");

function expose(bridge: PeepsDesktopBridge): Disposable {
  Object.defineProperty(window, "peepsDesktop", { value: bridge, configurable: true });
  return {
    [Symbol.dispose]: () => {
      Reflect.deleteProperty(window, "peepsDesktop");
    },
  };
}

function fakeBridge(start: PeepsBackgroundState) {
  let state = start;
  const bridge = {
    onCloseQuestion: () => () => {},
    answerCloseQuestion: async () => {},
    readBackground: async () => state,
    setKeepRunning: async (on: boolean) => (state = { ...state, close: on ? "keep" : "close" }),
    setStartAtSignIn: async (on: boolean) => (state = { ...state, startAtSignIn: on }),
  } satisfies PeepsDesktopBridge;
  return {
    bridge,
    set: (next: PeepsBackgroundState) => {
      state = next;
    },
    get: () => state,
  };
}

it("shows nothing outside the Windows app", async () => {
  await using screen = await render(<PeepsSettings />);
  expect(screen.container.textContent).toBe("");
});

it("switches both choices and says what each means", async () => {
  const fake = fakeBridge({ close: "ask", startAtSignIn: false });
  using _bridge = expose(fake.bridge);
  await using screen = await render(<PeepsSettings />);
  const keep = screen.getByRole("switch", { name: "Keep running when I close the window" });
  await expect.element(keep).not.toBeChecked();
  await expect.element(screen.getByText(/Not chosen yet/)).toBeVisible();
  await userEvent.click(keep);
  await expect.element(keep).toBeChecked();
  expect(fake.get().close).toBe("keep");
  await userEvent.click(keep);
  await expect.element(screen.getByText(/closes T3 Code and stops your bots/)).toBeVisible();
  await userEvent.click(screen.getByRole("switch", { name: /sign in to Windows/ }));
  await vi.waitFor(() => expect(fake.get().startAtSignIn).toBe(true));
});

it("follows the tray when the window comes back to the front", async () => {
  const fake = fakeBridge({ close: "keep", startAtSignIn: true });
  using _bridge = expose(fake.bridge);
  await using screen = await render(<PeepsSettings />);
  const keep = screen.getByRole("switch", { name: "Keep running when I close the window" });
  await expect.element(keep).toBeChecked();
  fake.set({ close: "close", startAtSignIn: true });
  window.dispatchEvent(new Event("focus"));
  await expect.element(keep).not.toBeChecked();
});

it("offers no sign-in start where Peeps does not write one, and says when a change fails", async () => {
  const fake = fakeBridge({ close: "keep", startAtSignIn: null });
  using _bridge = expose({ ...fake.bridge, setKeepRunning: () => Promise.reject(new Error("no")) });
  await using screen = await render(<PeepsSettings />);
  await expect.element(screen.getByRole("switch")).toBeVisible();
  expect(screen.getByRole("switch").elements()).toHaveLength(1);
  await userEvent.click(screen.getByRole("switch"));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByRole("switch")).toBeChecked();
});
