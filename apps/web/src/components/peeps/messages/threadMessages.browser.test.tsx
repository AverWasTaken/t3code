import { EnvironmentId, MessageId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import type { LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps } from "react";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../../test/render";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../../../session-logic";
import { MessagesTimeline } from "../../chat/MessagesTimeline";
import type { PeepsBot } from "../bots/botState";
import { specFromName } from "../faces/faceSpec";

const state = vi.hoisted(() => ({
  bots: [] as unknown[],
  shells: new Map<string, { title: string; projectId: string }>(),
}));
vi.mock(import("../bots/botState"), async (original) => ({
  ...(await original()),
  useBots: (() => state.bots) as never,
}));
vi.mock(import("~/state/entities"), async (original) => {
  const shellOf = ((ref: { environmentId: string; threadId: string } | null) =>
    ref === null
      ? null
      : (state.shells.get(`${ref.environmentId}:${ref.threadId}`) ?? null)) as never;
  return { ...(await original()), useThreadShell: shellOf, useQuietThreadShell: shellOf };
});

const ENV = EnvironmentId.make("environment-local");
const REMOTE = EnvironmentId.make("remote-machine");
const RUN = RunId.make("run-1");
const AT = "2026-12-02T09:00:00.000Z";

const bot = (name: string, environmentId = ENV): PeepsBot => ({
  key: `${environmentId}:p-${name}`,
  environmentId,
  projectId: ProjectId.make(`p-${name}`),
  workspaceRoot: `/home/a/.peeps/bots/${name}`,
  loaded: true,
  broken: false,
  file: {
    version: 1,
    id: name,
    name,
    face: specFromName(name, "mochi"),
    model: null,
    mainThreadId: `main-${name}`,
    template: null,
    createdAt: AT,
  },
});

type Props = ComponentProps<typeof MessagesTimeline>;

async function renderTimeline(
  chat: string,
  timelineEntries: Props["timelineEntries"],
  isWorking = false,
) {
  setup();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 800px; display: flex; flex-direction: column;";
  return render(
    <MessagesTimeline
      isWorking={isWorking}
      listRef={createRef<LegendListRef | null>()}
      latestRun={
        isWorking ? { runId: RUN, status: "running", startedAt: AT, completedAt: null } : null
      }
      turnDiffSummaries={[]}
      runs={[]}
      routeThreadKey={`${ENV}:${chat}`}
      onOpenThread={() => {}}
      onForkFromRun={async () => {}}
      supportsConversationRollback={false}
      onRevertToTurnCount={() => {}}
      isRevertingCheckpoint={false}
      onImageExpand={() => {}}
      activeThreadEnvironmentId={ENV}
      markdownCwd={undefined}
      resolvedTheme="light"
      timestampFormat="locale"
      workspaceRoot={undefined}
      anchorMessageId={null}
      onAnchorReady={() => {}}
      onAnchorSizeChanged={() => {}}
      contentInsetEndAdjustment={0}
      emptyPlaceholderInset={0}
      liveFollowEnabled
      onIsAtEndChange={() => {}}
      timelineEntries={timelineEntries}
    />,
    { container },
  );
}

const sentFrom = (chat: string, fields: Record<string, unknown>) =>
  renderTimeline(
    chat,
    deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems: [
        {
          position: 0,
          visibility: "local",
          sourceThreadId: chat,
          sourceItemId: "send",
          item: {
            id: "send",
            type: "dynamic_tool",
            threadId: chat,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            status: "completed",
            title: null,
            startedAt: null,
            completedAt: null,
            updatedAt: DateTime.makeUnsafe(AT),
            toolName: "mcp__t3-code__t3_thread_send",
            input: { threadId: "main-sunny", message: "hi" },
            ...fields,
          },
        } as never,
      ],
      optimisticMessages: [],
    }),
  );

const receivedIn = (chat: string, message: Record<string, unknown>) =>
  renderTimeline(chat, [
    {
      id: "entry-1",
      kind: "message",
      createdAt: AT,
      message: {
        id: MessageId.make("message-1"),
        role: "user",
        text: "Delivery test.\n\nPlease reply with received.",
        runId: null,
        createdAt: AT,
        updatedAt: AT,
        streaming: false,
        createdBy: "agent",
        ...message,
      },
    } as Props["timelineEntries"][number],
  ]);

function setup() {
  state.bots = [bot("sunny"), bot("wren"), bot("away", REMOTE)];
  state.shells = new Map([
    [`${ENV}:main-sunny`, { title: "Chat with me", projectId: "p-sunny" }],
    [`${ENV}:run-sunny`, { title: "Morning summary", projectId: "p-sunny" }],
    [`${ENV}:main-wren`, { title: "wren", projectId: "p-wren" }],
    [`${ENV}:plain`, { title: "Test Request", projectId: "code" }],
    [`${ENV}:other`, { title: "Fix login", projectId: "code" }],
  ]);
}

const text = (screen: { container: HTMLElement }) =>
  (screen.container.textContent ?? "").replace(/\s+/g, " ");

describe("a tool row that sends a message", () => {
  it("names the bot and links to its page", async () => {
    await using screen = await sentFrom("plain", {});
    await expect
      .element(screen.getByRole("link", { name: "sunny" }))
      .toHaveAttribute("href", `/bots/${ENV}/p-sunny`);
    expect(text(screen)).toContain("Sent a message to sunny");
    expect(text(screen)).not.toContain("T3 thread");
  });

  it("says so when the tool answers with an error", async () => {
    await using screen = await sentFrom("plain", { output: { isError: true } });
    await vi.waitFor(() => expect(text(screen)).toContain("Failed to send a message to sunny"));
  });

  it.each([
    ["inProgress", "Sending a message to"],
    ["failed", "Failed to send a message to"],
    ["declined", "Declined to send a message to"],
    ["stopped", "Stopped sending a message to"],
  ])("says when it is %s", async (toolLifecycleStatus, words) => {
    await using screen = await renderTimeline(
      "plain",
      [
        {
          id: "send",
          kind: "work",
          createdAt: AT,
          entry: {
            id: "send",
            createdAt: AT,
            tone: "tool",
            label: "t3_thread_send",
            itemType: "dynamic_tool",
            toolLifecycleStatus,
            ...(toolLifecycleStatus === "inProgress" ? { runId: RUN } : {}),
            structuredPayload: {
              type: "dynamic_tool",
              threadId: "plain",
              toolName: "mcp__t3-code__t3_thread_send",
              input: { threadId: "main-sunny", message: "hi" },
            },
          },
        } as unknown as Props["timelineEntries"][number],
      ],
      toolLifecycleStatus === "inProgress",
    );
    await vi.waitFor(() => expect(text(screen)).toContain(`${words} sunny`));
  });

  it("leaves T3's read rows alone", async () => {
    await using screen = await sentFrom("plain", {
      toolName: "mcp__t3-code__t3_thread_read",
      input: { threadId: "run-sunny" },
    });
    await expect.element(screen.getByRole("link", { name: "Morning summary" })).toBeVisible();
  });

  it("gives a plain thread its title and its link", async () => {
    await using screen = await sentFrom("plain", { input: { threadId: "other" } });
    await expect
      .element(screen.getByRole("link", { name: "Fix login" }))
      .toHaveAttribute("href", `/${ENV}/other`);
  });

  it("keeps T3's words for a thread nobody knows", async () => {
    await using screen = await sentFrom("plain", { input: { threadId: "deleted" } });
    await vi.waitFor(() => expect(text(screen)).toContain("Sent to a T3 thread"));
  });

  it("names a bot on a machine that is away", async () => {
    await using screen = await sentFrom("plain", {
      input: { threadId: "main-away", environmentId: REMOTE },
    });
    await expect
      .element(screen.getByRole("link", { name: "away" }))
      .toHaveAttribute("href", `/bots/${REMOTE}/p-away`);
  });

  it("uses a side thread's title inside its own bot", async () => {
    await using screen = await sentFrom("main-sunny", { input: { threadId: "run-sunny" } });
    await expect.element(screen.getByRole("link", { name: "Morning summary" })).toBeVisible();
  });
});

/** One heading, one link at most, and a fold button that reads as the message alone. */
async function namesSenderOnce(
  screen: Awaited<ReturnType<typeof receivedIn>>,
  sender: string,
): Promise<void> {
  await expect
    .element(screen.getByRole("button", { name: "Delivery test.", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("heading", { name: sender, exact: true })).toBeVisible();
  expect(screen.getByRole("heading").elements()).toHaveLength(1);
  const row = screen.container.querySelector("[data-user-message-attribution='agent']")!;
  const shown = [...row.querySelectorAll("h3, button > span")].filter(
    (element) => getComputedStyle(element).display !== "none",
  );
  expect(shown.map((element) => element.textContent)).toEqual([sender, "Delivery test."]);
}

describe("a message another thread sent", () => {
  it("says which thread sent it, above the folded text", async () => {
    await using screen = await receivedIn("main-sunny", {
      senderThreadId: ThreadId.make("plain"),
    });
    await expect
      .element(screen.getByRole("link", { name: "Test Request" }))
      .toHaveAttribute("href", `/${ENV}/plain`);
    expect(text(screen)).toContain("Test Request sent a message");
    await namesSenderOnce(screen, "Test Request sent a message");
    // The pill holds the message alone, and still opens.
    const fold = screen.getByRole("button", { name: "Delivery test." });
    await expect.element(fold).toHaveAttribute("aria-expanded", "false");
    await fold.click();
    await expect.element(screen.getByText("Please reply with received.")).toBeVisible();
  });

  it("uses the bot's name and face when a bot sent it, in any chat", async () => {
    for (const chat of ["main-sunny", "plain"]) {
      await using screen = await receivedIn(chat, { senderThreadId: ThreadId.make("main-wren") });
      const link = screen.getByRole("link", { name: "wren" });
      await expect.element(link).toHaveAttribute("href", `/bots/${ENV}/p-wren`);
      expect(text(screen)).toContain("wren sent a message");
      await namesSenderOnce(screen, "wren sent a message");
      expect(link.element().closest("h3")!.querySelector("svg")).not.toBeNull();
    }
  });

  it("does not say the bot messaged itself when one of its runs did", async () => {
    await using screen = await receivedIn("main-sunny", {
      senderThreadId: ThreadId.make("run-sunny"),
    });
    await vi.waitFor(() => expect(text(screen)).toContain("Morning summary sent a message"));
  });

  it("has nothing to link to once the sender is deleted", async () => {
    await using screen = await receivedIn("main-sunny", { senderThreadId: ThreadId.make("gone") });
    await vi.waitFor(() => expect(text(screen)).toContain("Another thread sent a message"));
    expect(screen.container.querySelectorAll("a")).toHaveLength(0);
    await namesSenderOnce(screen, "Another thread sent a message");
  });

  it("names a thread on a linked machine without a link it could not follow", async () => {
    await using screen = await receivedIn("main-sunny", {
      linkedSender: { environmentId: "linked", threadId: "far", title: "Release lead" },
    });
    await vi.waitFor(() => expect(text(screen)).toContain("Release lead sent a message"));
    expect(screen.container.querySelectorAll("a")).toHaveLength(0);
  });

  it("stays T3's own row between two plain threads", async () => {
    await using screen = await receivedIn("plain", { senderThreadId: ThreadId.make("other") });
    await expect
      .element(screen.getByRole("button", { name: "Fix login Delivery test." }))
      .toBeVisible();
    await expect.element(screen.getByRole("heading", { name: "Fix login" })).toBeInTheDocument();
    expect(text(screen)).not.toContain("sent a message");
  });

  it("leaves the owner's own messages alone", async () => {
    await using screen = await receivedIn("main-sunny", { createdBy: "user" });
    await expect.element(screen.getByText("Delivery test.")).toBeVisible();
    expect(text(screen)).not.toContain("sent a message");
  });
});
