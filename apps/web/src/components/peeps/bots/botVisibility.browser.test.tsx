import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../../test/render";
import { appAtomRegistry } from "../../../rpc/atomRegistry";

const stub = await vi.hoisted(async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const keep = <A,>(value: A) => Atom.make(value).pipe(Atom.keepAlive);
  return {
    Atom,
    AsyncResult,
    projects: keep<readonly unknown[]>([]),
    threads: keep<readonly unknown[]>([]),
    tasks: keep<readonly unknown[]>([]),
    config: keep<unknown>(null),
    runs: new Set<string>(),
    file: keep<unknown>(AsyncResult.initial()),
  };
});

vi.mock("../../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../../state/projects", () => ({
  environmentProjects: { projectsAtom: stub.projects },
}));
vi.mock("../../../state/threads", () => ({
  environmentThreadShells: { quietThreadShellsAtom: stub.threads },
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    configValueAtom: () => stub.config,
    scheduledTasksLive: () =>
      stub.Atom.make((get) => stub.AsyncResult.success({ tasks: get(stub.tasks) })),
  },
}));
vi.mock("../../../state/environments", () => ({ useConnectedEnvironmentIds: () => [] }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  createEnvironmentRpcQueryAtomFamily: () => () => stub.Atom.make((get) => get(stub.file)),
  createEnvironmentQueryAtomFamily: () => (target: { input: { threadId: string } }) =>
    stub.Atom.make(
      stub.AsyncResult.success(
        stub.runs.has(target.input.threadId) ? "scheduled-task-message:daily" : "typed-message",
      ),
    ),
}));

const { readPeepsVisibleProjects, usePeepsVisibleProjects } = await import("./botProjects");
const { isPeepsBotProject, peepsProjectTitle } = await import("./botProjectCheck");
const { usePeepsVisibleThreadShells } = await import("./botState");
const { resolveThreadActionProjectRef } = await import("../../../lib/chatThreadActions");

const environmentId = EnvironmentId.make("local");
const BOT = ProjectId.make("bot-project");
const CODE = ProjectId.make("code-project");
const botProject = { environmentId, id: BOT, workspaceRoot: "/home/a/.peeps/bots/testbot" };
const codeProject = { environmentId, id: CODE, workspaceRoot: "/home/a/code" };
const thread = (id: string, title: string, projectId = BOT) => ({
  environmentId,
  id: ThreadId.make(id),
  projectId,
  title,
});
const MAIN = thread("main-uuid", "Testbot");
const BY_HAND = thread("e18caf5f-0000-4000-8000-000000000000", "Made by hand");
const BY_BOT = thread("mcp:launch:140550196c2b", "Made by the bot");
const RUN = thread(`thread:project:${BOT}:d06a4a02`, "Testbot: daily job");

function setup(projects: readonly unknown[], threads: readonly unknown[]) {
  appAtomRegistry.set(stub.projects, projects);
  appAtomRegistry.set(stub.threads, threads);
  appAtomRegistry.set(stub.tasks, [{ projectId: BOT, title: RUN.title }]);
  appAtomRegistry.set(stub.config, { newProjectsRoot: "/home/a/.peeps/projects" });
  appAtomRegistry.set(
    stub.file,
    stub.AsyncResult.success({
      exists: true,
      contents: JSON.stringify({ id: "bot", name: "Testbot", mainThreadId: "main-uuid" }),
    }),
  );
  stub.runs.clear();
  stub.runs.add(RUN.id);
}

function Lists() {
  const threads = usePeepsVisibleThreadShells(
    useAtomValue(stub.threads as unknown as Atom.Atom<never[]>),
  );
  const projects = usePeepsVisibleProjects(
    useAtomValue(stub.projects as unknown as Atom.Atom<never[]>),
  );
  return (
    <>
      <p data-testid="threads">{threads.map((entry) => entry.title).join(", ")}</p>
      <p data-testid="projects">{projects.map((entry) => entry.id).join(", ")}</p>
    </>
  );
}

it("keeps the owner's and the bot's threads listed when a bot is the only project", async () => {
  setup([botProject], [MAIN, BY_HAND, BY_BOT, RUN]);
  await using screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <Lists />
    </RegistryContext>,
  );
  await vi.waitFor(() =>
    expect(screen.getByTestId("threads").element().textContent).toBe(
      "Made by hand, Made by the bot",
    ),
  );
  await vi.waitFor(() => expect(screen.getByTestId("projects").element().textContent).toBe(""));
});

it("still knows a bot's chat while bot.json cannot be read again", async () => {
  setup([botProject], [MAIN, BY_HAND]);
  await using screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <Lists />
    </RegistryContext>,
  );
  const threads = () => screen.getByTestId("threads").element().textContent;
  await vi.waitFor(() => expect(threads()).toBe("Made by hand"));
  appAtomRegistry.set(stub.file, stub.AsyncResult.initial());
  appAtomRegistry.set(stub.threads, [MAIN, BY_HAND, BY_BOT]);
  await vi.waitFor(() => expect(threads()).toBe("Made by hand, Made by the bot"));
});

it("hides nothing when there are no bots", async () => {
  setup([codeProject], [thread("a", "One", CODE), thread("b", "Two", CODE)]);
  await using screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <Lists />
    </RegistryContext>,
  );
  await vi.waitFor(() =>
    expect(screen.getByTestId("threads").element().textContent).toBe("One, Two"),
  );
  await vi.waitFor(() =>
    expect(screen.getByTestId("projects").element().textContent).toBe("code-project"),
  );
});

it("knows a bot's folder before the machine's config arrives", () => {
  setup([botProject, codeProject], []);
  appAtomRegistry.set(stub.config, null);
  expect(readPeepsVisibleProjects([botProject, codeProject] as never).map((p) => p.id)).toEqual([
    CODE,
  ]);
});

it("never sends a new thread to a bot's folder", () => {
  setup([botProject, codeProject], []);
  expect(
    readPeepsVisibleProjects([botProject, codeProject] as never).map((project) => project.id),
  ).toEqual([CODE]);
  expect(isPeepsBotProject({ environmentId, projectId: BOT })).toBe(true);
  const start = (defaultProjectId: ProjectId | null) =>
    resolveThreadActionProjectRef({
      activeThread: { environmentId, projectId: BOT },
      activeDraftThread: { environmentId, projectId: BOT },
      defaultProjectRef: defaultProjectId && { environmentId, projectId: defaultProjectId },
      handleNewThread: async () => null,
    });
  expect(start(CODE)).toEqual({ environmentId, projectId: CODE });
  // Nothing but bots: no project at all, so the app offers to add one.
  expect(start(null)).toBeNull();
  // The palette names the project a new thread would go to, so a bot has no name there.
  expect(peepsProjectTitle({ environmentId, id: BOT, title: "Testbot" })).toBeNull();
  expect(peepsProjectTitle({ environmentId, id: CODE, title: "Code" })).toBe("Code");
});
