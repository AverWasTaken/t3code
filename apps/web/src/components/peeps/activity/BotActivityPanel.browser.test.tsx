import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";
import { specFromName } from "../faces/faceSpec";
import type { PeepsBot } from "../bots/botState";

const state = vi.hoisted(() => ({
  connected: true,
  pages: new Map<number | null, unknown>(),
  identity: undefined as unknown,
  opened: [] as string[],
}));

vi.mock("~/state/environments", () => ({
  useConnectedEnvironmentIds: () => (state.connected ? ["local"] : []),
}));
vi.mock("~/hooks/useNowMinute", () => ({ useNowMinute: () => "2026-12-02T10:30" }));
vi.mock("../bots/botState", () => ({
  useBotThreads: () => [
    { id: "thread:main", title: "Sunny" },
    { id: "thread:other", title: "Do this for me" },
  ],
}));
vi.mock("./ChatToolsDialog", () => ({
  ChatToolsDialog: ({ threadId }: { threadId: string }) => <p>asked about {threadId}</p>,
}));
vi.mock("./ConfirmBot", () => ({
  ConfirmBotDialog: ({ open }: { open: boolean }) => (open ? <p>asked about the bot</p> : null),
}));
vi.mock("./peepsApi", () => ({
  botActivityQuery: ({ input }: { input: { before: number | null } }) =>
    Atom.make(state.pages.get(input.before) as never),
  botIdentityQuery: () => Atom.make((state.identity ?? AsyncResult.initial()) as never),
}));

const { BotActivityPanel } = await import("./BotActivityPanel");

const bot: PeepsBot = {
  key: "local:p",
  environmentId: EnvironmentId.make("local"),
  projectId: ProjectId.make("p"),
  workspaceRoot: "/home/a/.peeps/bots/sunny",
  loaded: true,
  broken: false,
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

const show = (page: unknown, options: { connected?: boolean } = {}) => {
  state.connected = options.connected ?? true;
  state.pages = new Map([[null, page]]);
  state.opened = [];
  return render(
    <BotActivityPanel
      bot={bot}
      onOpenThread={(id: ThreadId) => state.opened.push(id)}
      onNewChat={() => {}}
    />,
  );
};

const ready = (items: unknown[], next: number | null = null) =>
  AsyncResult.success({ peeps: 1, state: "ready", counts: true, items, next });
const refused = {
  id: 2,
  at: "2026-12-02T10:00:00.000Z",
  threadId: "thread:other",
  kind: "bot.refused",
  result: "another-agent-wrote",
};

it("lists what happened, says why not, and opens the chat", async () => {
  await using screen = await show(ready([refused]));
  await expect
    .element(screen.getByText("Because another chat wrote into this chat."))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /Do this for me/ }));
  expect(state.opened).toEqual(["thread:other"]);
});

it("joins what repeats, and says when the folder moved", async () => {
  const again = { ...refused, id: 1, at: "2026-12-02T09:00:00.000Z" };
  await using screen = await show(
    AsyncResult.success({
      peeps: 1,
      state: "ready",
      counts: false,
      items: [refused, again],
      next: null,
    }),
  );
  await expect.element(screen.getByText(/2 times/)).toBeVisible();
  await expect.element(screen.getByText(/don't work in any/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Check this bot" }));
  await expect.element(screen.getByText("asked about the bot")).toBeVisible();
});

it("lists chats where bot tools stopped, and asks about one", async () => {
  state.identity = AsyncResult.success({
    peeps: 1,
    state: "ready",
    counts: true,
    chats: [
      { threadId: "thread:main", counts: true, why: null, canAsk: false },
      { threadId: "thread:other", counts: false, why: "another-agent-wrote", canAsk: true },
      { threadId: "thread:gone", counts: false, why: "another-agent-wrote", canAsk: true },
    ],
  });
  await using screen = await show(ready([]));
  await userEvent.click(screen.getByRole("button", { name: "Take a look at “Do this for me”" }));
  await expect.element(screen.getByText("asked about thread:other")).toBeVisible();
  state.identity = undefined;
});

it("shows older pages one at a time", async () => {
  await using screen = await show(ready([refused], 2));
  state.pages.set(
    2,
    ready([{ ...refused, id: 1, kind: "bot.noticed", result: "ok", threadId: null }]),
  );
  await userEvent.click(screen.getByRole("button", { name: "Show older" }));
  await expect.element(screen.getByText("Started keeping activity")).toBeVisible();
  expect(screen.getByRole("button", { name: "Show older" }).elements()).toEqual([]);
});

it.each([
  ["an older server", AsyncResult.success({ state: "older" }), /older version/],
  [
    "a folder that is no bot there",
    AsyncResult.success({ state: "not-a-bot" }),
    /doesn't count this folder/,
  ],
  ["a sign-in that may not look", AsyncResult.success({ state: "denied" }), /can't view/],
  [
    "newer data",
    AsyncResult.success({ peeps: 1, state: "unavailable", reason: "newer" }),
    /Update Peeps/,
  ],
  [
    "damaged data",
    AsyncResult.success({ peeps: 1, state: "unavailable", reason: "damaged" }),
    /left it as it is/,
  ],
  ["nothing yet", ready([]), /Nothing yet/],
  ["a failed request", AsyncResult.fail("x"), /Could not load/],
  [
    "a busy file",
    AsyncResult.success({ peeps: 1, state: "unavailable", reason: "busy" }),
    /Could not load/,
  ],
])("says what is going on with %s", async (_, page, text) => {
  await using screen = await show(page);
  await expect.element(screen.getByText(text)).toBeVisible();
});

it("says a machine is offline, with the last list when there is one", async () => {
  {
    await using screen = await show(AsyncResult.initial(), { connected: false });
    await expect.element(screen.getByText(/offline, so activity/)).toBeVisible();
  }
  await using screen = await show(ready([refused]), { connected: false });
  await expect.element(screen.getByText(/last known activity/)).toBeVisible();
  await expect.element(screen.getByText("Could not use bot tools")).toBeVisible();
});

it("tells under Advanced which chats count, and why not", async () => {
  state.identity = AsyncResult.success({
    peeps: 1,
    state: "ready",
    counts: true,
    chats: [
      { threadId: "thread:main", counts: true, why: null },
      { threadId: "thread:other", counts: false, why: "not-started-by-you" },
    ],
  });
  await using screen = await show(ready([]));
  await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
  await expect
    .element(
      screen.getByText("Doesn't work here: you didn't start the chat, or part of it was imported"),
    )
    .toBeVisible();
});
