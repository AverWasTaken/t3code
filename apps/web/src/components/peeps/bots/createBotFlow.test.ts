import type { ModelSelection } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { specFromName } from "../faces/faceSpec";
import { parseBotFile } from "./botFile";
import { BotCreationError, runBotCreation, type BotCreationPorts } from "./createBotFlow";

const model = { instanceId: "claudeAgent", model: "claude-haiku-5-5" } as ModelSelection;

function fakeMachine(existing: readonly string[] = [], overrides: Partial<BotCreationPorts> = {}) {
  const steps: string[] = [];
  const files = new Map<string, string>();
  const ports: BotCreationPorts = {
    newProjectsRoot: "C:\\Users\\J\\.peeps\\projects",
    runtimeMode: "full-access",
    takenFolderNames: [],
    folderExists: async (path) => existing.includes(path),
    createProject: async ({ workspaceRoot }) => {
      steps.push(`project ${workspaceRoot}`);
      return { projectId: "p1", workspaceRoot };
    },
    writeFile: async (_cwd, relativePath, contents) => {
      steps.push(`write ${relativePath}`);
      files.set(relativePath, contents);
    },
    createThread: async ({ threadId }) => {
      steps.push(`thread ${threadId}`);
    },
    deleteProject: async (projectId) => {
      steps.push(`delete ${projectId}`);
    },
    newThreadId: () => "t1",
    newBotId: () => "b1",
    now: () => new Date("2026-12-02T09:00:00.000Z"),
    ...overrides,
  };
  return { ports, steps, files };
}

const request = {
  name: " Leo ",
  purpose: "Watch my PRs.",
  face: specFromName("Leo", "jelly"),
  model: null,
  effectiveModel: model,
  template: null,
};

describe("creating a bot", () => {
  it("makes the folder, then the files, then the chat, and bot.json last", async () => {
    const { ports, steps, files } = fakeMachine();
    const created = await runBotCreation(request, ports);
    expect(steps).toEqual([
      "project C:\\Users\\J\\.peeps\\bots\\leo",
      "write SOUL.md",
      "write AGENTS.md",
      "write CLAUDE.md",
      "write MEMORY.md",
      "thread t1",
      "write bot.json",
    ]);
    expect(created).toMatchObject({ projectId: "p1", threadId: "t1" });
    expect(parseBotFile(files.get("bot.json") ?? "", () => request.face)).toMatchObject({
      id: "b1",
      name: "Leo",
      mainThreadId: "t1",
      model: null,
    });
  });

  it("keeps the face picker's seed as the bot id", async () => {
    const { ports, files } = fakeMachine();
    await runBotCreation({ ...request, id: "seed-1" }, ports);
    expect(parseBotFile(files.get("bot.json") ?? "", () => request.face)?.id).toBe("seed-1");
  });

  it("skips folders that already exist on disk or belong to another bot", async () => {
    const { ports, steps } = fakeMachine(["C:\\Users\\J\\.peeps\\bots\\leo-2"], {
      takenFolderNames: ["leo"],
    });
    await runBotCreation(request, ports);
    expect(steps[0]).toBe("project C:\\Users\\J\\.peeps\\bots\\leo-3");
  });

  it("writes no bot.json and unregisters the folder when the chat cannot be made", async () => {
    const { ports, files, steps } = fakeMachine([], {
      createThread: async () => {
        throw new Error("offline");
      },
    });
    await expect(runBotCreation(request, ports)).rejects.toThrow("offline");
    expect(files.has("bot.json")).toBe(false);
    expect(steps.at(-1)).toBe("delete p1");
  });

  it("refuses a machine that does not say where its projects live", async () => {
    const { ports } = fakeMachine([], { newProjectsRoot: null });
    await expect(runBotCreation(request, ports)).rejects.toBeInstanceOf(BotCreationError);
  });
});
