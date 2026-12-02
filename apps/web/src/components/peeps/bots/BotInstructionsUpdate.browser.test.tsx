import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import "../../../index.css";
import { render } from "../../../../test/render";
import { currentInstructions, SHIPPED_INSTRUCTIONS } from "./botInstructions";

const OLD = SHIPPED_INSTRUCTIONS[0]!("Sunny");

const stub = await vi.hoisted(async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const disk = { contents: "", truncated: false };
  return {
    disk,
    written: [] as string[],
    file: Atom.make(() => AsyncResult.success({ ...disk })),
  };
});
vi.mock("./botState", () => ({ botFileQuery: () => stub.file }));
vi.mock("./createBot", () => ({
  writeBotFile: async (_environment: unknown, _cwd: unknown, path: string, contents: string) => {
    stub.written.push(`${path}:${contents}`);
    stub.disk.contents = contents;
  },
}));

const { BotInstructionsUpdate } = await import("./BotInstructionsUpdate");
const { appAtomRegistry } = await import("~/rpc/atomRegistry");
const { RegistryContext } = await import("@effect/atom-react");

const show = (contents: string, truncated = false) => {
  stub.disk.contents = contents;
  stub.disk.truncated = truncated;
  appAtomRegistry.refresh(stub.file);
  return render(
    <RegistryContext value={appAtomRegistry}>
      <BotInstructionsUpdate
        bot={
          {
            environmentId: EnvironmentId.make("local"),
            projectId: ProjectId.make("p"),
            workspaceRoot: "/home/a/.peeps/bots/sunny",
            file: { name: "Sunny" },
          } as never
        }
      />
    </RegistryContext>,
  );
};

beforeEach(() => {
  stub.written.length = 0;
});

it.each([
  ["a bot that is up to date", currentInstructions("Sunny"), false],
  ["a file the owner wrote", "# Mine", false],
  ["a file that was not read whole", OLD, true],
])("offers nothing for %s", async (_, contents, truncated) => {
  await using screen = await show(contents, truncated);
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("shows what changes first, then saves exactly that", async () => {
  await using screen = await show(`${OLD}\nMy own line.\n`);
  await userEvent.click(screen.getByRole("button", { name: "See what changes" }));
  await expect.element(page.getByRole("heading", { name: /Reminders/ })).toBeVisible();
  expect(stub.written).toEqual([]);
  await userEvent.click(page.getByRole("button", { name: "Update instructions" }));
  await vi.waitFor(() => expect(stub.written).toHaveLength(1));
  expect(stub.written[0]).toMatch(/^AGENTS\.md:/);
  expect(stub.written[0]).toContain("## Reminders");
  expect(stub.written[0]).toContain("My own line.");
  await expect
    .element(screen.getByRole("button", { name: "See what changes" }))
    .not.toBeInTheDocument();
});

it("does not save over a file that changed while the owner was reading", async () => {
  await using screen = await show(OLD);
  await userEvent.click(screen.getByRole("button", { name: "See what changes" }));
  stub.disk.contents = `${OLD}\nWritten meanwhile.\n`;
  await userEvent.click(page.getByRole("button", { name: "Update instructions" }));
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(stub.written).toEqual([]);
  await userEvent.click(page.getByRole("button", { name: "Update instructions" }));
  await vi.waitFor(() => expect(stub.written).toHaveLength(1));
  expect(stub.written[0]).toContain("Written meanwhile.");
});
