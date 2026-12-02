import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { PeepsBot } from "../bots/botState";
import { specFromName } from "../faces/faceSpec";
import { botNameFor, botOfThread, threadSendTarget, type PlacedThread } from "./threadBots";

const LOCAL = EnvironmentId.make("local");
const REMOTE = EnvironmentId.make("remote");

const bot = (name: string, environmentId = LOCAL): PeepsBot => ({
  key: `${environmentId}:${name}`,
  environmentId,
  projectId: ProjectId.make(`project-${name}`),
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
    createdAt: "2026-12-02T09:00:00.000Z",
  },
});
const sunny = bot("sunny");
const wren = bot("wren");
const bots = [sunny, wren];

const at = (
  threadId: string,
  projectId: ProjectId | null,
  environmentId = LOCAL,
): PlacedThread => ({ environmentId, threadId: ThreadId.make(threadId), projectId });

describe("botNameFor", () => {
  const plain = at("plain", ProjectId.make("code"));
  const sunnyMain = at("main-sunny", sunny.projectId);
  const sunnyRun = at("run-1", sunny.projectId);

  it("names a bot's main chat and its other threads after the bot", () => {
    expect(botNameFor(bots, sunnyMain, plain)).toBe(sunny);
    expect(botNameFor(bots, sunnyRun, plain)).toBe(sunny);
    expect(botNameFor(bots, sunnyRun, at("main-wren", wren.projectId))).toBe(sunny);
    expect(botNameFor(bots, sunnyRun, null)).toBe(sunny);
  });

  it("keeps a side thread's title inside its own bot, where the bot's name says nothing", () => {
    expect(botNameFor(bots, sunnyRun, sunnyMain)).toBeNull();
    expect(botNameFor(bots, sunnyMain, sunnyRun)).toBe(sunny);
  });

  it("knows a main chat whose thread is not loaded", () => {
    expect(botNameFor(bots, at("main-sunny", null), plain)).toBe(sunny);
    expect(botOfThread(bots, at("run-1", null))).toBeNull();
  });

  it("leaves plain, unknown and deleted threads to T3", () => {
    expect(botNameFor(bots, plain, sunnyMain)).toBeNull();
    expect(botNameFor(bots, at("gone", null), sunnyMain)).toBeNull();
    expect(botNameFor([], sunnyMain, plain)).toBeNull();
  });

  it("does not mix up machines", () => {
    expect(botNameFor(bots, at("main-sunny", sunny.projectId, REMOTE), plain)).toBeNull();
    const away = bot("sunny", REMOTE);
    expect(botNameFor([...bots, away], at("main-sunny", null, REMOTE), plain)).toBe(away);
  });
});

const send = (fields: Record<string, unknown>) =>
  ({
    type: "dynamic_tool",
    toolName: "mcp__t3-code__t3_thread_send",
    input: { threadId: "target", message: "hi" },
    ...fields,
  }) as unknown as OrchestrationV2TurnItem;

describe("threadSendTarget", () => {
  it("reads the thread from the call, on this machine unless it names another", () => {
    expect(threadSendTarget(send({}), LOCAL)?.ref).toEqual({
      environmentId: LOCAL,
      threadId: "target",
    });
    expect(
      threadSendTarget(send({ input: { threadId: "target", environmentId: "remote" } }), LOCAL)
        ?.ref,
    ).toEqual({ environmentId: REMOTE, threadId: "target" });
    expect(
      threadSendTarget(
        send({ input: { toolName: "t3_thread_send", args: { threadId: "target" } } }),
        LOCAL,
      )?.ref.threadId,
    ).toBe("target");
    expect(
      threadSendTarget(send({ toolName: "t3-code.t3_thread_send" }), LOCAL)?.ref.threadId,
    ).toBe("target");
  });

  it("falls back to the result when a long message arrives as a summary", () => {
    const item = send({
      input: { summary: "a very long message…", truncated: true },
      output: { threadId: "target" },
    });
    expect(threadSendTarget(item, LOCAL)?.ref.threadId).toBe("target");
  });

  it("ignores other tools and calls that do not say where they go yet", () => {
    expect(threadSendTarget(undefined, LOCAL)).toBeNull();
    expect(threadSendTarget(send({ input: {} }), LOCAL)).toBeNull();
    expect(threadSendTarget(send({ input: { threadId: 3 } }), LOCAL)).toBeNull();
    expect(threadSendTarget(send({ toolName: "mcp__t3-code__t3_thread_read" }), LOCAL)).toBeNull();
    expect(threadSendTarget(send({ toolName: "mcp__other__send" }), LOCAL)).toBeNull();
  });
});
