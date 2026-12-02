import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { assert, describe, it } from "@effect/vitest";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";

import { backgroundWanted, keepRunningWith } from "./background.ts";

describe("backgroundWanted", () => {
  it("is on in the installed Windows app only", () => {
    const wanted = (platform: NodeJS.Platform, isPackaged: boolean, testSwitch?: string) =>
      backgroundWanted({ platform, isPackaged, testSwitch });
    assert.isTrue(wanted("win32", true));
    for (const platform of ["darwin", "linux", "freebsd"] as const) {
      assert.isFalse(wanted(platform, true));
      assert.isFalse(wanted(platform, true, "1"));
      assert.isFalse(wanted(platform, false, "1"));
    }
  });

  it("stays off in Peeps Dev unless its test switch is set", () => {
    const dev = (testSwitch?: string) =>
      backgroundWanted({ platform: "win32", isPackaged: false, testSwitch });
    assert.isFalse(dev());
    assert.isFalse(dev("0"));
    assert.isTrue(dev("1"));
  });
});

describe("keepRunningWith", () => {
  const layer = Layer.mergeAll(
    DesktopState.layer,
    Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
      stateDir: "C:\\home\\userdata",
    } as DesktopEnvironment.DesktopEnvironment["Service"]),
    Layer.mock(DesktopWindow.DesktopWindow, {}),
  );
  const asked = (answer: boolean) => {
    const requests: { stateDir: string; serverFailing: boolean }[] = [];
    return {
      requests,
      hide: (request: { stateDir: string; serverFailing: boolean }) => {
        requests.push({ stateDir: request.stateDir, serverFailing: request.serverFailing });
        return answer;
      },
    };
  };

  it.effect("goes by the tray's answer and passes on a server that cannot start", () =>
    Effect.gen(function* () {
      const yes = asked(true);
      assert.isTrue(yield* keepRunningWith(yes));
      assert.isFalse(yield* keepRunningWith(asked(false)));
      const state = yield* DesktopState.DesktopState;
      yield* SubscriptionRef.set(state.primaryBackendStartup, {
        _tag: "Failing",
      } as DesktopState.PrimaryBackendStartup);
      yield* keepRunningWith(yes);
      assert.deepEqual(yes.requests, [
        { stateDir: "C:\\home\\userdata", serverFailing: false },
        { stateDir: "C:\\home\\userdata", serverFailing: true },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("never asks while Peeps is quitting", () =>
    Effect.gen(function* () {
      const tray = asked(true);
      const state = yield* DesktopState.DesktopState;
      yield* Ref.set(state.quitting, true);
      assert.isFalse(yield* keepRunningWith(tray));
      assert.deepEqual(tray.requests, []);
    }).pipe(Effect.provide(layer)),
  );
});
