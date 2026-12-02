import { ProjectReadFileError } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import { machineRefused } from "./botState";

it("tells a machine's own no from a connection that is gone", () => {
  expect(
    machineRefused(
      AsyncResult.failure(
        Cause.fail(
          new ProjectReadFileError({
            cwd: "/bots/sunny",
            relativePath: "bot.json",
            failure: "operation_failed",
          } as never),
        ),
      ),
    ),
  ).toBe(true);
  expect(machineRefused(AsyncResult.failure(Cause.fail(new Error("not connected"))))).toBe(false);
  expect(machineRefused(AsyncResult.initial(true))).toBe(false);
});
