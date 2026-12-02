import { expect, it } from "vite-plus/test";

// Must stay the only import this file makes: the order is what is under test.
it("lets the connection runtime load first", async () => {
  await expect(import("../../../connection/runtime")).resolves.toHaveProperty(
    "connectionAtomRuntime",
  );
});
