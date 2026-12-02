import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "../../../index.css";
import { render } from "../../../../test/render";
import { specFromName } from "../faces/faceSpec";
import type { PeepsBot } from "../bots/botState";

const stub = await vi.hoisted(async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    Atom,
    AsyncResult,
    standing: null as unknown,
    summary: null as unknown,
    summaries: new Map<string, unknown>(),
    chat: null as unknown,
    tasks: [] as unknown[],
    sent: [] as { command: string; input: unknown }[],
    result: { state: "ready", result: "ok" } as unknown,
    allowed: true,
  };
});
const command = (name: string) => ({
  name,
  permissionAtom: () => stub.Atom.make(() => stub.allowed),
});

vi.mock("~/state/environments", () => ({
  useConnectedEnvironmentIds: () => ["local", "one", "two", "three", "four", "five", "six"],
  useEnvironmentIdentities: () => [{ environmentId: "local", label: "hp" }],
}));
vi.mock("~/state/entities", () => ({ useQuietThreadShell: () => stub.chat }));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: () => ({ data: { tasks: stub.tasks, timeZone: "UTC" } }),
}));
vi.mock("~/state/server", () => ({
  EMPTY_SERVER_PROVIDERS: [],
  serverEnvironment: {
    providersValueAtom: () => stub.Atom.make(() => []),
    scheduledTasksLive: () => "tasks",
    upsertScheduledTask: command("upsert"),
    runScheduledTaskNow: command("run"),
    setScheduledTaskEnabled: command("enable"),
  },
}));
vi.mock("~/state/threads", () => ({
  threadEnvironment: { setRuntimeMode: { name: "mode" } },
  environmentThreadShells: { quietThreadShellAtom: () => "shell" },
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    (one: { name: string }) =>
    async ({ input }: { input: unknown }) => {
      stub.sent.push({ command: one.name, input });
      return { _tag: "Success", value: one.name === "click" ? stub.result : { task: {} } };
    },
}));
vi.mock("../bots/createBot", () => ({
  defaultBotModel: () => null,
  offeredMode: (_: string, __: unknown, mode: string) => mode,
}));
vi.mock("~/rpc/atomRegistry", () => ({
  appAtomRegistry: { get: () => stub.chat, refresh: () => {} },
}));

vi.mock("../bots/ScheduleTrust", () => ({
  useTrustSaved: () => async () => {
    stub.sent.push({ command: "trust", input: null });
  },
}));
vi.mock("../activity/peepsApi", () => ({
  botStandingQuery: () => stub.Atom.make(() => stub.AsyncResult.success(stub.standing)),
  botSchedulesQuery: () =>
    stub.Atom.make(() => stub.AsyncResult.success({ state: "ready", schedules: [] })),
  botsSummaryQuery: ({ environmentId }: { environmentId: string }) => {
    const known = stub.summaries.get(environmentId);
    if (known !== undefined) return known;
    const atom = stub.Atom.make(() => stub.AsyncResult.success(stub.summary));
    stub.summaries.set(environmentId, atom);
    return atom;
  },
  botClickCommand: { name: "click" },
  allBotsCommand: { name: "all" },
  clickResult: (result: { value: { result?: string; state: string } }) =>
    result.value.result ?? result.value.state,
}));

const { BotPermissions } = await import("./BotPermissions");
const { BotPausedNotice } = await import("./BotPausedNotice");
const { AllBots } = await import("./AllBots");
const { PausedElsewhere } = await import("./PausedElsewhere");

const bot = {
  key: "local:p",
  environmentId: EnvironmentId.make("local"),
  projectId: ProjectId.make("p"),
  workspaceRoot: "/home/a/.peeps/bots/sunny",
  loaded: true,
  broken: false,
  file: {
    name: "Sunny",
    face: specFromName("Sunny", "mochi"),
    model: null,
    mainThreadId: "main",
  },
} as unknown as PeepsBot;

const TEXT = "highest-permissions: auto\nmessages: ask\nschedules: any\nturns-a-day: 150\n";
const standing = (patch: object = {}) => ({
  peeps: 1,
  state: "ready",
  policy: null,
  policyAt: null,
  text: TEXT,
  pause: null,
  schedules: [],
  turns: { today: 12, limit: 150, from: [{ source: "schedule", name: "Daily", count: 12 }] },
  ...patch,
});

const setup = (answer: unknown) => {
  stub.standing = answer;
  stub.chat = null;
  stub.tasks = [];
  stub.sent = [];
  stub.result = { state: "ready", result: "ok" };
  stub.allowed = true;
};
const radio = (name: RegExp) => page.getByRole("radio", { name });

it("says a bot nobody set anything for works as before", async () => {
  setup(standing());
  await using _screen = await render(<BotPermissions bot={bot} />);
  await expect.element(page.getByText(/It works as it did before/)).toBeVisible();
  for (const name of [/Careful/, /Normal/, /Trusted/]) {
    await expect.element(radio(name)).not.toBeChecked();
  }
});

it("asks what to do with the chat and the schedules, and does both", async () => {
  setup(standing());
  stub.chat = { id: "main", runtimeMode: "full-access", latestRun: null, runtime: null };
  stub.tasks = [
    {
      id: "t1",
      title: "Daily",
      prompt: "p",
      enabled: true,
      schedule: { type: "interval", everyMs: 1 },
      projectId: "p",
      threadId: null,
      threadMode: "new_thread",
      workspaceStrategy: { type: "root" },
      modelSelection: {},
      runtimeMode: "auto",
      interactionMode: "default",
    },
  ];
  await using _screen = await render(<BotPermissions bot={bot} />);
  await userEvent.click(radio(/Careful/));
  await userEvent.click(page.getByRole("button", { name: "Set to Careful…" }));
  expect(stub.sent).toEqual([]);
  await expect.element(page.getByText(/Change its main chat too/)).toBeVisible();
  await expect.element(page.getByText(/Change its schedules too \(1\)/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Set to Careful", exact: true }));
  await vi.waitFor(() =>
    expect(stub.sent.map((sent) => sent.command)).toEqual(["click", "mode", "upsert"]),
  );
  expect(stub.sent[0]!.input).toEqual({
    projectId: "p",
    click: "preset",
    preset: "careful",
    seen: null,
  });
  expect(stub.sent[1]!.input).toEqual({ threadId: "main", runtimeMode: "approval-required" });
  expect(stub.sent[2]!.input).toMatchObject({ id: "t1", runtimeMode: "approval-required" });
});

it("leaves the chat alone when the owner says so, and never cuts a running turn", async () => {
  setup(standing());
  stub.chat = {
    id: "main",
    runtimeMode: "full-access",
    latestRun: null,
    runtime: { status: "waiting", activeRunId: "r" },
  };
  await using _screen = await render(<BotPermissions bot={bot} />);
  await userEvent.click(radio(/Normal/));
  await userEvent.click(page.getByRole("button", { name: "Set to Normal…" }));
  const confirm = page.getByRole("button", { name: "Set to Normal", exact: true });
  await expect.element(page.getByText(/Wait until it is done/)).toBeVisible();
  await expect.element(confirm).toBeDisabled();
  await userEvent.click(page.getByRole("checkbox", { name: /Change its main chat/ }));
  await expect.element(page.getByText(/schedules that run in it are stopped/)).toBeVisible();
  await userEvent.click(confirm);
  await vi.waitFor(() => expect(stub.sent.map((sent) => sent.command)).toEqual(["click"]));
});

it("keeps nothing it was refused", async () => {
  setup(standing());
  stub.result = { state: "ready", result: "changed" };
  await using _screen = await render(<BotPermissions bot={bot} />);
  await userEvent.click(radio(/Trusted/));
  await userEvent.click(page.getByRole("button", { name: "Set to Trusted…" }));
  await userEvent.click(page.getByRole("button", { name: "Set to Trusted", exact: true }));
  await expect.element(page.getByText(/changed somewhere else/)).toBeVisible();
});

it("edits as text under Advanced, and names the wrong line", async () => {
  setup(standing({ policy: { preset: "custom" }, policyAt: "2026-12-02" }));
  await using _screen = await render(<BotPermissions bot={bot} />);
  await userEvent.click(page.getByRole("button", { name: "Advanced" }));
  await expect.element(page.getByText(/12 of 150 runs/)).toBeVisible();
  await expect.element(page.getByText("Schedules: Daily")).toBeVisible();
  await userEvent.fill(page.getByLabelText("Edit as text"), "admin: yes");
  stub.result = { state: "ready", result: "bad", line: 1, problem: "unknown", name: "admin" };
  await userEvent.click(page.getByRole("button", { name: "Save these rules" }));
  await expect.element(page.getByText(/Line 1: “admin”/)).toBeVisible();
  expect(stub.sent[0]!.input).toMatchObject({ text: "admin: yes", seen: "2026-12-02" });
});

it.each([
  [{ state: "older" }, /older version/],
  [{ state: "denied" }, /can't change this/],
  [{ peeps: 1, state: "unavailable", reason: "newer" }, /can't be read/],
])("says when there is nothing to set", async (answer, words) => {
  setup(answer);
  await using _screen = await render(<BotPermissions bot={bot} />);
  await expect.element(page.getByText(words)).toBeVisible();
});

const pause = (reason: string) => ({ state: "active", reason, count: 151, at: "2026-12-02" });

it("says why it is paused and what most came from, and resumes", async () => {
  setup(standing({ pause: pause("limit") }));
  await using _screen = await render(<BotPausedNotice bot={bot} />);
  await expect.element(page.getByText(/151 runs in 24 hours/)).toBeVisible();
  await expect.element(page.getByText(/It still answers you/)).toBeVisible();
  await expect.element(page.getByText(/Most came from “Daily” \(12\)/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Resume" }));
  expect(stub.sent).toEqual([{ command: "click", input: { projectId: "p", click: "resume" } }]);
});

it("lists what is off, and what is still off after Resume", async () => {
  const schedules = [
    { taskId: "a", title: "Daily", was: "on", missed: false },
    { taskId: "b", title: "Call mom", was: "on", missed: true },
  ];
  setup(standing({ schedules }));
  await using _screen = await render(<BotPausedNotice bot={bot} />);
  await expect.element(page.getByText("Still off after Resume")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Run “Call mom” now" }));
  await userEvent.click(page.getByRole("button", { name: "Switch “Daily” on" }));
  await userEvent.click(page.getByRole("button", { name: "Leave “Daily” off" }));
  expect(stub.sent).toEqual([
    { command: "run", input: { id: "b" } },
    { command: "enable", input: { id: "a", enabled: true } },
    { command: "click", input: { projectId: "p", click: "leave-off", taskId: "a", off: true } },
  ]);
});

it("keeps one off after Resume, and takes that back", async () => {
  const schedules = [
    { taskId: "a", title: "Daily", was: "on", missed: false },
    { taskId: "b", title: "Weekly", was: "left", missed: false },
    { taskId: "c", title: "Made meanwhile", was: "new", missed: false },
  ];
  setup(standing({ pause: pause("owner"), schedules }));
  await using _screen = await render(<BotPausedNotice bot={bot} />);
  await userEvent.click(
    page.getByRole("button", { name: "3 schedules are off while it is paused" }),
  );
  await expect.element(page.getByText("Stays off after Resume.")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Keep “Daily” off after Resume" }));
  await userEvent.click(page.getByRole("button", { name: /Undo: “Weekly”/ }));
  expect(page.getByRole("button", { name: /Made meanwhile/ }).elements()).toHaveLength(0);
  expect(stub.sent.map((sent) => sent.input)).toEqual([
    { projectId: "p", click: "leave-off", taskId: "a", off: true },
    { projectId: "p", click: "leave-off", taskId: "b", off: false },
  ]);
});

it("shows nothing for a bot that is not paused", async () => {
  setup(standing());
  await using screen = await render(<BotPausedNotice bot={bot} />);
  expect(screen.container.textContent).toBe("");
});

const summary = (bots: unknown[]) => ({ peeps: 1, state: "ready", bots });
it.each([
  ["one", [{ paused: null }, { paused: pause("limit") }], "Pause all bots"],
  ["five", [{ paused: null }, { paused: pause("all") }], "Resume all bots"],
  ["two", [{ paused: pause("all") }, { paused: pause("owner") }], "Resume all bots"],
  ["three", [{ paused: pause("owner") }], null],
  ["four", [], null],
])("offers to pause or resume all (%s)", async (machine, bots, name) => {
  setup(standing());
  stub.summary = summary(bots.map((one) => ({ projectId: "p", preset: null, mode: null, ...one })));
  await using screen = await render(
    <AllBots bots={[{ ...bot, environmentId: EnvironmentId.make(machine) }]} />,
  );
  if (name === null) {
    expect(screen.container.textContent).toBe("");
    return;
  }
  await userEvent.click(page.getByRole("button", { name }));
  expect(stub.sent).toEqual([
    { command: "all", input: name === "Pause all bots" ? "pause-all" : "resume-all" },
  ]);
});

it("offers Resume for a paused bot that left the bots folder", async () => {
  setup(standing());
  stub.summary = summary([
    { projectId: "here", title: "Sunny", outside: false, paused: pause("limit") },
    { projectId: "gone", title: "Moss", outside: true, paused: pause("limit") },
    { projectId: "no-file", title: "Pip", outside: false, paused: pause("owner") },
    { projectId: "fine", title: "Rex", outside: false, paused: null },
  ]);
  await using _screen = await render(
    <PausedElsewhere environmentId={EnvironmentId.make("six")} shown={new Set(["here"])} />,
  );
  await expect.element(page.getByRole("button", { name: "Resume “Pip”" })).toBeVisible();
  expect(page.getByRole("button").elements()).toHaveLength(2);
  await userEvent.click(page.getByRole("button", { name: "Resume “Moss”" }));
  expect(page.getByText("Sunny").elements()).toHaveLength(0);
  expect(stub.sent).toEqual([{ command: "click", input: { projectId: "gone", click: "resume" } }]);
});
