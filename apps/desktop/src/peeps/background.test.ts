import { assert, describe, it } from "@effect/vitest";

import { backgroundWanted } from "./background.ts";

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
