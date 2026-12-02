import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";

const stub = vi.hoisted(() => ({ threads: [] as unknown[], connected: true }));
vi.mock("./botState", () => ({ useBotThreads: () => stub.threads }));
vi.mock("~/state/environments", () => ({
  useConnectedEnvironmentIds: () => (stub.connected ? ["local"] : []),
}));

const { BotWaitingNotice } = await import("./BotWaitingNotice");

const thread = (id: string, patch: object) => ({
  id: ThreadId.make(id),
  title: id,
  updatedAt: "2026-12-02T09:00:00.000Z",
  archivedAt: null,
  latestRun: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingSubagentRequest: null,
  pendingGuestMessageCount: 0,
  runtime: null,
  ...patch,
});

const opened: string[] = [];
const show = (shown: string | null) =>
  render(
    <BotWaitingNotice
      bot={{ environmentId: EnvironmentId.make("local"), projectId: ProjectId.make("p") } as never}
      shownThreadId={shown === null ? null : ThreadId.make(shown)}
      onOpen={(threadId) => opened.push(threadId)}
    />,
  );

it("names every run that waits for an answer and leads to it", async () => {
  stub.connected = true;
  stub.threads = [
    thread("approval", { hasPendingApprovals: true }),
    thread("question", { hasPendingUserInput: true }),
    thread("idle", {}),
    thread("archived", { hasPendingApprovals: true, archivedAt: "2026-12-02T09:00:00.000Z" }),
  ];
  await using screen = await show(null);
  await expect.element(screen.getByText(/“approval” is waiting/)).toBeVisible();
  await expect.element(screen.getByText(/“question” is waiting/)).toBeVisible();
  expect(screen.getByRole("button").elements()).toHaveLength(2);
  await userEvent.click(screen.getByRole("button", { name: "Answer" }).first());
  expect(opened).toEqual(["approval"]);
});

it("says nothing about the chat on screen", async () => {
  stub.connected = true;
  stub.threads = [thread("approval", { hasPendingApprovals: true })];
  await using _screen = await show("approval");
  expect(page.getByRole("button").elements()).toHaveLength(0);
});

it("offers no answer on a machine that is offline", async () => {
  stub.connected = false;
  stub.threads = [thread("approval", { hasPendingApprovals: true })];
  await using _screen = await show(null);
  expect(page.getByRole("button").elements()).toHaveLength(0);
});
