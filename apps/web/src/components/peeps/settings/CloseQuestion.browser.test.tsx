import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import "../../../index.css";
import { act, render } from "../../../../test/render";
import { CloseQuestion } from "./CloseQuestion";
import type { PeepsDesktopBridge } from "./peepsDesktop";

function desktop() {
  const answers: [string, boolean][] = [];
  let ask: Parameters<PeepsDesktopBridge["onCloseQuestion"]>[0] | null = null;
  const bridge: PeepsDesktopBridge = {
    onCloseQuestion: (listener) => {
      ask = listener;
      return () => {
        ask = null;
      };
    },
    answerCloseQuestion: async (answer, startAtSignIn) => {
      answers.push([answer, startAtSignIn]);
    },
    readBackground: () => new Promise(() => {}),
    setKeepRunning: () => new Promise(() => {}),
    setStartAtSignIn: () => new Promise(() => {}),
  };
  Object.defineProperty(window, "peepsDesktop", { value: bridge, configurable: true });
  return {
    answers,
    listening: () => ask !== null,
    ask: (startAtSignIn: boolean | null) => act(() => ask?.({ startAtSignIn })),
    takeBack: () => act(() => ask?.(null)),
    [Symbol.dispose]: () => {
      Reflect.deleteProperty(window, "peepsDesktop");
    },
  };
}

const keep = () => page.getByRole("button", { name: "Keep bots running" });
const tick = () => page.getByRole("checkbox", { name: "Start T3 Code when I sign in to Windows" });

it("shows nothing in a browser or before it is asked", async () => {
  await using screen = await render(<CloseQuestion />);
  expect(screen.container.textContent).toBe("");
  using app = desktop();
  await using _inApp = await render(<CloseQuestion />);
  expect(app.listening()).toBe(true);
  expect(page.getByRole("dialog").elements()).toHaveLength(0);
});

it("keeps the bots running, with the tick only when ticked", async () => {
  using app = desktop();
  await using _screen = await render(<CloseQuestion />);
  await app.ask(false);
  await expect
    .element(page.getByRole("dialog", { name: /Keep your bots running after you close/ }))
    .toBeVisible();
  await expect.element(page.getByText(/next to the clock/)).toBeVisible();
  await expect.element(page.getByText(/must stay on and you signed in/)).toBeVisible();
  await expect.element(tick()).not.toBeChecked();
  await userEvent.click(tick());
  await userEvent.click(keep());
  expect(app.answers).toEqual([["keep", true]]);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("closes and stops the bots", async () => {
  using app = desktop();
  await using _screen = await render(<CloseQuestion />);
  await app.ask(false);
  await userEvent.click(page.getByRole("button", { name: "Close and stop bots" }));
  expect(app.answers).toEqual([["close", false]]);
});

it.each(["Esc", "the X"])("answers nothing with %s", async (way) => {
  using app = desktop();
  await using _screen = await render(<CloseQuestion />);
  await app.ask(false);
  await expect.element(keep()).toBeVisible();
  if (way === "Esc") await userEvent.keyboard("{Escape}");
  else await userEvent.click(page.getByRole("button", { name: "Close", exact: true }));
  expect(app.answers).toEqual([["cancel", false]]);
});

it("keeps the tick when asked again while open, and starts over afterwards", async () => {
  using app = desktop();
  await using _screen = await render(<CloseQuestion />);
  await app.ask(false);
  await userEvent.click(tick());
  await app.ask(false);
  await expect.element(tick()).toBeChecked();
  await userEvent.keyboard("{Escape}");
  await app.ask(false);
  await expect.element(tick()).not.toBeChecked();
});

it("goes away without an answer when the app asks in its own box", async () => {
  using app = desktop();
  await using _screen = await render(<CloseQuestion />);
  await app.ask(false);
  await expect.element(keep()).toBeVisible();
  await app.takeBack();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(app.answers).toEqual([]);
});

it("reads both facts out with the question", async () => {
  using app = desktop();
  await using _screen = await render(<CloseQuestion />);
  await app.ask(false);
  await expect
    .element(page.getByRole("dialog"))
    .toHaveAccessibleDescription(expect.stringMatching(/next to the clock.*you signed in/s));
});

it("has no tick where Peeps does not start at sign-in, and stops listening when it goes", async () => {
  using app = desktop();
  {
    await using _screen = await render(<CloseQuestion />);
    await app.ask(null);
    await expect.element(keep()).toBeVisible();
    expect(page.getByRole("checkbox").elements()).toHaveLength(0);
  }
  expect(app.listening()).toBe(false);
});
